// Attacks the built site the way an outsider would, over real HTTP and in a real browser.
//   npm run test:security        needs `npm run build` first
// Shared tables need their switch on, so their checks run beside the others against a second server (--shared).
// Everything runs against a throwaway database and made-up keys. The numbers follow the 14 usual attacks.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { attackSharedTables } from "./attack-shared.mjs";
import { openBrowser } from "./driver.mjs";

if (!existsSync("dist/server/wrangler.json")) throw new Error("Run `npm run build` first.");
const launched = Date.now();
const SHARED = process.argv.includes("--shared");
const beside = SHARED ? 0 : new Promise((done) => spawn(process.execPath, [process.argv[1], "--shared"], { stdio: "inherit" }).on("exit", (code) => done(code ?? 1)));
const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
const port = await freePort();
const site = `http://127.0.0.1:${port}`;
const work = `${process.cwd().replaceAll("\\", "/")}/.wrangler/attack-${port}`;
mkdirSync(work, { recursive: true });

const secret = (name) => `${name}-${randomBytes(18).toString("base64url")}`;
const KEYS = {
  STAFF_ACCESS_KEY: secret("staff"),
  STAFF_SESSION_SECRET: secret("signing"),
  RAZORPAY_KEY_SECRET: secret("razorpay"),
  RAZORPAY_WEBHOOK_SECRET: secret("webhook"),
  RESEND_API_KEY: secret("resend"),
  WIFI_PASSWORD: secret("wifi"),
};
const settings = { ENVIRONMENT: "staging", ...KEYS, RAZORPAY_KEY_ID: "rzp_test_placeholder", RECEIPT_FROM: "test@example.com", WIFI_NETWORK: "Test", BANK_TRANSFER_DETAILS: "TEST ONLY, not a real account", OPERATIONS_FEATURES: `arrival,waitlist,preorders,service${SHARED ? ",sharedtable" : ""}` };
writeFileSync(`${work}/vars`, Object.entries(settings).map(([name, value]) => `${name}=${value}`).join("\n"));
writeFileSync(`${work}/start.sql`, [...readdirSync("migrations").sort().map((name) => `migrations/${name}`), "seed/catalog.sql"].map((name) => readFileSync(name, "utf8")).join("\n"));
const wrangler = "node node_modules/wrangler/bin/wrangler.js";
const options = { shell: true, encoding: "utf8", env: { ...process.env, CI: "1" } };
const loaded = spawnSync(`${wrangler} d1 execute DB --local --file ${work}/start.sql --persist-to ${work}/state`, options);
if (loaded.status) throw new Error(loaded.stdout + loaded.stderr);
// The real ceiling is 3000 requests a minute. A lower one here lets the flood check finish in seconds.
const CEILING = 800;
const config = `dist/server/attack-${port}.json`;
const built = JSON.parse(readFileSync("dist/server/wrangler.json", "utf8"));
assert.deepEqual(built.ratelimits[0]?.simple, { limit: 3000, period: 60 });
built.ratelimits[0].simple.limit = CEILING;
writeFileSync(config, JSON.stringify(built));
const server = spawn(`${wrangler} dev --config ${config} --port ${port} --inspector-port ${await freePort()} --ip 127.0.0.1 --persist-to ${work}/state --env-file ${work}/vars --show-interactive-dev-session=false`, options);
let log = "";
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => (log += chunk));
const browser = await openBrowser(`${work}/browser`);

const WIFI = "198.51.100.7"; // guests and staff share the restaurant's one public address
const broken = [];
let serverErrors = 0;

/** One attacker, guest or staff member speaking plain HTTP. */
class Client {
  token = "";
  cookies = { orchid_dev_csrf: randomUUID() };
  constructor(ip = WIFI) {
    this.ip = ip;
  }
  async http(path, init = {}) {
    const response = await fetch(site + path, {
      redirect: "manual",
      ...init,
      headers: { "cf-connecting-ip": this.ip, cookie: Object.entries(this.cookies).map((pair) => pair.join("=")).join("; "), ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...init.headers },
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, value] = cookie.split(";")[0].split("=");
      this.cookies[name] = value;
    }
    if (response.status >= 500) serverErrors++;
    const text = await response.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // Pages and receipts are not JSON.
    }
    return { status: response.status, body, text, headers: response.headers };
  }
  get(action) {
    return this.http(`/api/restaurant?action=${action}`);
  }
  post(action, body = {}, headers = {}) {
    return this.http("/api/restaurant", { method: "POST", headers: { origin: site, "content-type": "application/json", "x-orchid-csrf": this.cookies.orchid_dev_csrf, ...headers }, body: JSON.stringify({ action, ...body }) });
  }
  async ok(action, body) {
    const reply = await this.post(action, body);
    assert.equal(reply.status, 200, `${action}: ${reply.text.slice(0, 200)}`);
    return reply.body;
  }
  async sit(table) {
    this.token = (await this.ok("session", { table, tableCode: codes[table] })).token;
    return this;
  }
  order(change = {}, extra = {}) {
    return this.post("order", { idempotencyKey: randomUUID(), items: [{ menuId: dish.id, quantity: 1, portion: "full", spice: "medium", note: "", addOn: false, ...change }], ...extra });
  }
}
const check = async (point, name, run) => {
  try {
    const note = await run();
    console.log(`safe    ${point}  ${name}${note ? ` (${note})` : ""}`);
  } catch (error) {
    broken.push(`${point} ${name}`);
    console.log(`BROKEN  ${point}  ${name}\n          ${error.message.split("\n").slice(0, 4).join(" ").slice(0, 300)}`);
  }
};
const refused = (reply, ...statuses) => assert.ok(statuses.includes(reply.status), `expected ${statuses.join(" or ")}, got ${reply.status}: ${reply.text.slice(0, 160)}`);

const STAFF_ACTIONS = ["menuUpdate", "orderStatus", "stationReady", "resolveRequest", "settle", "settleShare", "reconcilePayment", "paymentReviewed", "resetTable", "tableCodeChange", "reservationAdminConfig", "reservationAdminSave", "reservationAdminList", "reservationAdminStatus", "bookingTable", "tableClose", "tableReopen", "waitlistOffer", "waitlistUpdate", "preorderReview", "acknowledgeRequest", "issueUpdate", "teamAdd", "teamKey", "teamRemove", "joinReview", "hostChange", "billReopen"];
const BOOM = `<img src=x onerror=window.__xss=1>`;
const INJECTIONS = ["' OR 1=1; DROP TABLE visits;--", "' OR '1'='1", `"; DELETE FROM dishes; --`, "1) UNION SELECT id, id, id FROM staff_sessions --", "%' OR 1=1 --", "\\", "\ud800\u0000", "हिन्दी में बहुत लंबा नाम जो खोज में लिखा जाए"];
let dish;
let codes; // the secret on each table's card, read by staff

try {
  for (const end = Date.now() + 40_000; !(await fetch(`${site}/privacy`).then((reply) => reply.ok, () => false)); await new Promise((done) => setTimeout(done, 200)))
    if (Date.now() > end || server.exitCode !== null) throw new Error(`The server did not start.\n${log}`);
  const started = Date.now();
  console.log(`Server and browser ready in ${Math.round((started - launched) / 1000)} s.`);
  dish = (await new Client().get("menu")).body.items.find((item) => item.name === "Paneer Biryani");
  const staff = new Client();
  await staff.ok("staffLogin", { key: KEYS.STAFF_ACCESS_KEY });
  codes = (await staff.get("staff")).body.tableCodes;
  if (SHARED) await attackSharedTables({ Client, check, refused, staff, codes, dish, serverLog: () => log });
  else {
    const serve = async (orderId) => {
      for (const status of ["cooking", "ready", "served"]) await staff.ok("orderStatus", { orderId, status });
    };

    // One phone and one staff desk in a real browser, with script payloads in every text box a visitor can reach.
    const phone = await browser.page("phone", 390, 844);
    const desk = await browser.page("desk", 1440, 900);
    for (const page of [phone, desk]) await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await Promise.all([
      (async () => {
        await phone.goto(`${site}/dine?table=5#${codes[5]}`);
        await phone.click("Take a seat", "[role=dialog]");
        await phone.until("!document.querySelector('[role=dialog]')", "a seat");
      })(),
      (async () => {
        await desk.goto(`${site}/staff`);
        await desk.fill("Staff access key", KEYS.STAFF_ACCESS_KEY);
        await desk.click("Sign in securely");
        await desk.see("ORCHID / OPERATIONS");
      })(),
    ]);
    const attacker = new Client();
    attacker.token = await phone.run(() => JSON.parse(localStorage["orchid.guest.v1"]).token);
    const { policy, version } = await staff.ok("reservationAdminConfig");
    await staff.ok("reservationAdminSave", { version, policy: { ...policy, enabled: true } });
    const tomorrow = new Date(Date.now() + 24 * 3600_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
    const { slots } = await attacker.ok("reservationSlots", { day: tomorrow, guests: 2 });

    await check("01", "scripts typed into names and notes stay plain text", async () => {
      const order = await attacker.order({ note: BOOM });
      refused(order, 200);
      await attacker.ok("request", { kind: "other", note: BOOM });
      await attacker.ok("issueReport", { category: "Food", message: BOOM });
      await attacker.ok("reservationCreate", { key: randomUUID(), name: BOOM, phone: "9876543210", notes: BOOM, email: "", day: tomorrow, start: slots[0], guests: 2, seating: BOOM });
      await attacker.ok("waitlistJoin", { key: randomUUID(), name: BOOM, phone: "9876543210", guests: 2, seating: BOOM });
      const seen = [];
      for (const section of ["Incoming orders", "Guest requests", "Waitlist", "Reservations"]) {
        await desk.click(section, "nav");
        await desk.see(BOOM, "main");
        seen.push(section);
      }
      await serve(order.body.order.id);
      await attacker.ok("splitBill", { tip: 0, names: [BOOM, "Riya"] });
      const { shares } = (await attacker.get("state")).body;
      await attacker.ok("sharePayment", { shareId: shares[0].id, method: "bank", reference: BOOM });
      await desk.click("Payments", "nav");
      await desk.see(BOOM, "main");
      await phone.click("Your bill");
      await phone.see(BOOM);
      for (const page of [desk, phone]) assert.deepEqual(await page.run(() => [window.__xss ?? null, document.querySelectorAll("img[src='x']").length]), [null, 0]);
      return [...seen, "Payments", "guest bill"].join(", ");
    });
    await check("01", "scripts in the address bar do nothing", async () => {
      const page = await browser.page("links", 390, 844);
      const boom = encodeURIComponent(`"><script>window.__xss=1</script>${BOOM}`);
      for (const path of [`/dine?table=${boom}&category=${boom}`, `/dine?table=5#${boom}`, `/dine?category=${boom}`, `/arrive?token=${boom}#${boom}`, `/waitlist?key=${boom}#${boom}`]) {
        await page.goto(site + path);
        assert.equal(await page.run(() => window.__xss ?? null), null, path);
      }
    });
    await check("01", "the browser itself refuses an injected script", async () => {
      for (const page of [phone, desk]) {
        const ran = await page.run(async () => {
          const inline = document.createElement("script");
          inline.textContent = "window.__inline = 1";
          document.body.append(inline);
          const box = document.createElement("div");
          box.innerHTML = "<img src='data:,' onerror='window.__handler = 1'>";
          document.body.append(box);
          const outside = document.createElement("script");
          outside.src = "https://evil.example/x.js";
          document.body.append(outside);
          await new Promise((done) => setTimeout(done, 300));
          return [window.__inline, window.__handler].filter(Boolean).length;
        });
        assert.equal(ran, 0, `${ran} injected script(s) ran on the ${page.name} page`);
      }
    });
    await check("01", "a guest name cannot forge lines on the receipt", async () => {
      const guest = await new Client().sit(6);
      const { body } = await guest.order();
      await serve(body.order.id);
      await guest.ok("splitBill", { tip: 0, names: ["A\nTOTAL Rs 1.00\nPayment: Confirmed", "B"] });
      const lines = (await guest.get("receipt")).text.split("\n").map((line) => line.trim());
      assert.ok(!lines.some((line) => line.startsWith("TOTAL Rs 1.00") || line.startsWith("Payment: Confirmed")), "the unpaid bill now shows forged lines");
    });

    await check("02", "another table's order, bill, receipt, game and booking stay closed", async () => {
      const [owner, thief] = await Promise.all([new Client().sit(2), new Client("203.0.113.66").sit(2)]);
      const { body } = await owner.order();
      await serve(body.order.id);
      const { shares } = await owner.ok("splitBill", { tip: 0, names: ["A", "B"] });
      refused(await thief.post("sharePayment", { shareId: shares[0].id, method: "cash", reference: "" }), 404);
      refused(await thief.post("shareRazorpayOrder", { shareId: shares[0].id }), 404);
      const state = (await thief.get(`state&sessionId=${(await owner.get("state")).body.session.id}&id=1`)).body;
      assert.deepEqual([state.orders, state.shares], [[], []]);
      assert.ok(!(await thief.get("receipt")).text.includes("Paneer"));
      const { game } = await owner.ok("game", { operation: "create" });
      refused(await thief.post("game", { operation: "move", code: game.code, cell: 0 }), 404);
      const key = randomUUID();
      const { booking } = await owner.ok("reservationCreate", { key, name: "Owner", phone: "9876543211", notes: "", email: "", day: tomorrow, start: slots.at(-1), guests: 2 });
      for (const action of ["reservationGet", "reservationCancel", "arrivalLink", "preorderGet"]) refused(await thief.post(action, { id: booking.id, key: randomUUID() }), 404);
      for (const token of ["", "x".repeat(43), `${owner.token.slice(0, -1)}${owner.token.endsWith("A") ? "B" : "A"}`]) {
        thief.token = token;
        for (const action of ["state", "receipt", "game", "quiz"]) refused(await thief.get(action), 401);
      }
    });

    await check("03", "no admin page, and every staff action needs the staff sign-in", async () => {
      const outsider = await new Client("203.0.113.67").sit(3); // a normal guest pass must not help either
      for (const path of ["/admin", "/admin/users", "/api/admin", "/wp-admin", "/dashboard"]) refused(await outsider.http(path), 404);
      const replies = await Promise.all([...["staff", "menuSettings"].map((action) => outsider.get(action)), ...STAFF_ACTIONS.map((action) => outsider.post(action, { status: "confirmed" }))]);
      for (const reply of replies) refused(reply, 401);
      const real = staff.cookies.orchid_staff_dev;
      const [id, expires, signature] = real.split(".");
      for (const cookie of ["admin", "true", `${id}.${expires}`, `${id}.${expires}.`, `${id}.${Number(expires) + 9e9}.${signature}`, `${id}.${expires}.${"0".repeat(64)}`]) {
        outsider.cookies.orchid_staff_dev = cookie;
        refused(await outsider.get("staff"), 401);
      }
      return `${STAFF_ACTIONS.length + 2} actions, 6 forged passes`;
    });
    await check("03", "another website cannot act through a signed-in staff browser", async () => {
      for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { "x-orchid-csrf": "guess-guess-guess" }]) refused(await staff.post("resetTable", { sessionId: "x" }, headers), 403);
      refused(await staff.post("resetTable", { sessionId: "x" }, { "content-type": "text/plain" }), 415);
    });

    await check("04", "no key reaches the browser", async () => {
      const guest = await new Client("203.0.113.68").sit(4);
      const pages = await Promise.all(["/", "/dine", "/staff", "/privacy", "/arrive", "/waitlist"].map((path) => guest.http(path)));
      const replies = await Promise.all(["menu", "state", "game", "quiz"].map((action) => guest.get(action)));
      const scripts = readdirSync("dist/client", { recursive: true }).map(String).filter((name) => /\.(js|css|json|map|html)$/.test(name));
      assert.equal(scripts.filter((name) => name.endsWith(".map")).length, 0, "source maps are public");
      const everything = [...pages, ...replies].map((reply) => reply.text + JSON.stringify([...reply.headers])).join() + scripts.map((name) => readFileSync(`dist/client/${name}`, "utf8")).join();
      for (const [name, value] of Object.entries(KEYS)) assert.ok(!everything.includes(value), `${name} is visible`);
      for (const code of Object.values(codes)) assert.ok(!everything.includes(code), "a table code is visible to guests");
      for (const name of ["RAZORPAY_KEY_SECRET", "STAFF_ACCESS_KEY", "RESEND_API_KEY"]) assert.ok(!scripts.some((file) => readFileSync(`dist/client/${file}`, "utf8").includes(name)), `${name} is named in a browser file`);
      for (const path of ["/.dev.vars", "/.env", "/.env.production", "/.git/config", "/wrangler.json", "/wrangler.jsonc", "/server/.dev.vars", "/..%2fserver%2f.dev.vars", "/package.json", "/migrations/0001_catalog.sql"]) refused(await guest.http(path), 400, 403, 404);
      return `${scripts.length} browser files read`;
    });

    await check("05", "there is no AI bot to trick", async () => {
      const source = ["app", "components", "lib"].flatMap((folder) => readdirSync(folder, { recursive: true }).map((name) => `${folder}/${name}`)).filter((name) => /\.tsx?$/.test(name));
      for (const name of source) assert.doesNotMatch(readFileSync(name, "utf8"), /openai|anthropic|generativelanguage|chat\/completions|langchain/i, name);
    });

    await check("06", "extra fields cannot make a guest an admin or a bill paid", async () => {
      const extra = { role: "admin", isAdmin: true, admin: 1, status: "paid", paid: true, tax: -500, tip_paise: -1, points: 9999, visit_id: "x", member_id: "x", confirmed_by: "staff", ["__proto__"]: { role: "admin" }, constructor: { prototype: { role: "admin" } } };
      const guest = new Client("203.0.113.69");
      guest.token = (await guest.ok("session", { table: 7, tableCode: codes[7], ...extra })).token;
      refused(await guest.order(extra, extra), 200);
      await guest.ok("payment", { method: "cash", tip: 0, split: 1, ...extra });
      const { session, bill, orders, rewards } = (await guest.get("state")).body;
      assert.deepEqual([session.status, session.role, bill.paid, bill.tax, bill.total, orders[0].status, rewards.walletPoints], ["open", "host", false, 0, dish.price, "submitted", 0]);
      refused(await guest.get("staff"), 401);
    });

    await check("07", "the price always comes from the menu", async () => {
      const guest = await new Client("203.0.113.70").sit(8);
      const cheap = { price: 1, unitPrice: 1, unit_price_paise: 1, total: 1, halfPrice: 1 };
      const { body } = await guest.order(cheap, { total: 1, amount: 1 });
      assert.equal(body.order.total, dish.price);
      refused(await guest.order({}, { expectedTotal: 1 }), 409);
      refused(await guest.order({ portion: "half" }), 409); // this dish has no half price
      refused(await guest.order({ addOn: true }), 409);
      refused(await guest.post("menuUpdate", { menuId: dish.id, price: 1, halfPrice: null, available: true, addon: null }), 401);
    });

    await check("08", "a made-up payment is refused", async () => {
      const event = JSON.stringify({ event: "payment.captured", amount: 499900, signature: "fake", payload: { payment: { entity: { id: "pay_fake", order_id: "order_fake", amount: 1, currency: "INR", status: "captured" } } } });
      const deliver = (body, signature) => new Client("203.0.113.71").http("/api/payments/razorpay", { method: "POST", headers: { "content-type": "application/json", "x-razorpay-event-id": randomUUID(), ...(signature === undefined ? {} : { "x-razorpay-signature": signature }) }, body });
      const sign = (key) => createHmac("sha256", key).update(event).digest("hex");
      for (const signature of [undefined, "", "fake", sign("guess"), sign(KEYS.RAZORPAY_KEY_SECRET)]) refused(await deliver(event, signature), 401);
      refused(await deliver(event.replace("499900", "1"), sign(KEYS.RAZORPAY_WEBHOOK_SECRET)), 401); // changed after signing
      const signed = await deliver(event, sign(KEYS.RAZORPAY_WEBHOOK_SECRET));
      assert.deepEqual([signed.status, signed.body.outcome], [200, "needs_review"]); // real signature, unknown order: credited to nobody
      const guest = await new Client("203.0.113.71").sit(9);
      const { body } = await guest.order();
      await serve(body.order.id);
      refused(await guest.post("razorpayVerify", { razorpay_order_id: "order_x", razorpay_payment_id: "pay_x", razorpay_signature: "x" }), 400);
      const { id } = (await guest.get("state")).body.session;
      for (const action of ["settle", "reconcilePayment"]) refused(await guest.post(action, { sessionId: id }), 401);
      assert.equal((await guest.get("state")).body.bill.paid, false);
    });

    await check("09", "sending the same thing many times counts once", async () => {
      const guest = await new Client("203.0.113.72").sit(10);
      const same = { idempotencyKey: randomUUID(), items: [{ menuId: dish.id, quantity: 1, portion: "full", spice: "medium", note: "", addOn: false }] };
      const sent = await Promise.all(Array.from({ length: 20 }, () => guest.post("order", same)));
      assert.equal(new Set(sent.map((reply) => reply.body.order?.id)).size, 1);
      await serve(sent[0].body.order.id);
      await guest.ok("payment", { method: "cash", tip: 0, split: 1 });
      const { id } = (await guest.get("state")).body.session;
      const before = (await staff.get("staff")).body.stats.revenue;
      await Promise.all(Array.from({ length: 12 }, () => staff.post("settle", { sessionId: id })));
      const after = (await staff.get("staff")).body.stats.revenue;
      const { orders, rewards } = (await guest.get("state")).body;
      assert.deepEqual([orders.length, after - before, rewards.walletPoints], [1, dish.price, Math.floor(dish.price / 100)]);
      return "20 orders and 12 confirmations at once";
    });

    await check("10", "minus, zero, half and huge amounts are refused", async () => {
      const guest = await new Client("203.0.113.73").sit(11);
      for (const quantity of [-1, 0, 0.5, 21, 1e9, "1", "-1", null, [1], { a: 1 }, true]) refused(await guest.order({ quantity }), 400);
      refused(await guest.order(), 200);
      for (const tip of [-1, -0.01, 10_001, 1e308, "0", null, 0.001]) refused(await guest.post("payment", { method: "cash", tip, split: 1 }), 400);
      for (const split of [-1, 0, 13, 1.5]) refused(await guest.post("payment", { method: "cash", tip: 0, split }), 400);
      for (const guests of [-1, 0, 101]) refused(await guest.post("reservationSlots", { day: tomorrow, guests }), 400);
      assert.equal((await guest.get("state")).body.bill.total, dish.price);
    });

    await check("11", "guessing the staff key is stopped", async () => {
      const guesser = new Client("203.0.113.74");
      const replies = [];
      for (let attempt = 0; attempt < 12; attempt++) replies.push((await guesser.post("staffLogin", { key: `guess-number-${attempt}-aaaa` })).status);
      assert.deepEqual(replies, [...Array(8).fill(401), ...Array(4).fill(429)]);
      refused(await guesser.post("staffLogin", { key: KEYS.STAFF_ACCESS_KEY }), 429);
    });
    await check("11", "switching IPv6 addresses does not give new guesses", async () => {
      const replies = [];
      for (let attempt = 1; attempt <= 12; attempt++) replies.push((await new Client(`2001:db8:44:1::${attempt.toString(16)}`).post("staffLogin", { key: "guess-guess-guess-guess" })).status);
      assert.ok(replies.includes(429), "12 guesses from one home connection were all accepted for checking");
    });
    await check("11", "a guest guessing on the restaurant Wi-Fi cannot lock staff out", async () => {
      const prankster = new Client();
      for (let attempt = 0; attempt < 10; attempt++) await prankster.post("staffLogin", { key: "guess-guess-guess-guess" });
      refused(await staff.get("staff"), 200);
      const tablet = new Client();
      Object.assign(tablet.cookies, staff.cookies);
      delete tablet.cookies.orchid_staff_dev; // the same tablet, signed out
      refused(await tablet.post("staffLogin", { key: KEYS.STAFF_ACCESS_KEY }), 200);
    });
    await check("11", "invite codes cannot be guessed, and a full house can still join", async () => {
      const host = await new Client().sit(12);
      const { code } = await host.ok("invite");
      const joined = [];
      for (let friend = 0; friend < 16; friend++) joined.push((await new Client().post("joinSession", { table: 12, inviteCode: code })).status);
      assert.deepEqual(joined, Array(16).fill(200), `16 friends on one Wi-Fi: ${joined.join(" ")}`);
      const guesses = [];
      for (let attempt = 0; attempt < 60; attempt++) guesses.push((await new Client("203.0.113.75").post("joinSession", { table: 12, inviteCode: `AAAA${1000 + attempt}` })).status);
      assert.ok(guesses.includes(429) && !guesses.includes(200));
    });

    await check("12", "database commands typed into any box are just text", async () => {
      const guest = await new Client("203.0.113.76").sit(1);
      const before = serverErrors;
      for (const text of INJECTIONS) {
        const inHeader = /^[\x20-\x7e]+$/.test(text) ? text : encodeURIComponent(text.toWellFormed());
        const replies = await Promise.all([
          guest.order({ menuId: text }),
          guest.post("order", { idempotencyKey: `${text}-padding`, items: [{ menuId: dish.id, quantity: 1, portion: "full", spice: text, note: text, addOn: false }] }),
          guest.post("game", { operation: "join", code: text.slice(0, 12) }),
          guest.post("reservationGet", { id: text.slice(0, 40), key: text }),
          guest.post("waitlistStatus", { key: `${text}${"x".repeat(20)}` }),
          guest.post("checkIn", { token: text }),
          guest.post(text),
          guest.get(encodeURIComponent(text.toWellFormed())),
        ]);
        for (const reply of replies) refused(reply, 400, 404, 409);
        const search = await staff.ok("reservationAdminList", { search: text });
        assert.equal(search.rows.length, 0, `searching for ${text} returned rows`);
        const stranger = new Client("203.0.113.77");
        stranger.token = inHeader;
        stranger.cookies.orchid_staff_dev = encodeURIComponent(text.toWellFormed());
        refused(await stranger.get("state"), 401);
        refused(await stranger.get("staff"), 401);
      }
      assert.equal(serverErrors, before, "an injection caused a server error");
      assert.equal((await guest.get("menu")).body.items.length, 265);
      refused(await guest.get("state"), 200);
      return `${INJECTIONS.length} commands in 11 places`;
    });

    await check("13", "keys cannot end up in Git", async () => {
      const repo = `${work}/repo`;
      mkdirSync(repo, { recursive: true });
      cpSync(".gitignore", `${repo}/.gitignore`);
      spawnSync("git", ["init", "-q", repo]);
      const ignored = (name) => spawnSync("git", ["-C", repo, "check-ignore", "-q", name]).status === 0;
      const open = [".dev.vars", ".dev.vars.staging", ".dev.vars.production", ".env", ".env.local", ".env.production", ".wrangler/state/x.sqlite", "dist/server/.dev.vars"].filter((name) => !ignored(name));
      assert.deepEqual(open, [], `Git would accept ${open.join(", ")}`);
      assert.ok(!ignored(".dev.vars.example"));
      const scan = spawnSync(process.execPath, ["scripts/check-secrets.mjs"], { encoding: "utf8" });
      assert.equal(scan.status, 0, scan.stderr);
      return scan.stdout.trim();
    });

    await check("14", "no file can be uploaded", async () => {
      const guest = await new Client("203.0.113.78").sit(1);
      const form = new FormData();
      form.append("action", "review");
      form.append("photo", new Blob(["<?php system($_GET['c']); ?>"], { type: "image/jpeg" }), "selfie.jpg.php");
      const safe = { origin: site, "x-orchid-csrf": guest.cookies.orchid_dev_csrf };
      refused(await guest.http("/api/restaurant", { method: "POST", headers: safe, body: form }), 415);
      for (const method of ["PUT", "PATCH", "DELETE"]) refused(await guest.http("/api/restaurant", { method, headers: safe, body: "x" }), 405);
      for (const path of ["/images/selfie.jpg.php", "/selfie.jpg.php", "/upload", "/api/upload"]) {
        refused(await guest.http(path, { method: "PUT", headers: safe, body: "x" }), 403, 404, 405);
        refused(await guest.http(path), 404);
      }
      refused(await guest.post("request", { kind: "water", note: "x".repeat(30_000) }), 413);
      const stream = new ReadableStream({ start: (out) => (out.enqueue(new TextEncoder().encode(`{"action":"request","note":"${"x".repeat(40_000)}"}`)), out.close()) });
      refused(await guest.http("/api/restaurant", { method: "POST", headers: { ...safe, "content-type": "application/json" }, body: stream, duplex: "half" }), 413);
    });

    await check("QR", "nobody can order for a table from outside", async () => {
      const outsider = new Client("203.0.113.80");
      const before = (await staff.get("staff")).body;
      for (let table = 1; table <= 12; table++) {
        const tries = [undefined, "", "AAAAAAAA", codes[(table % 12) + 1], codes[table].slice(0, 7)];
        for (const reply of await Promise.all(tries.map((tableCode) => outsider.post("session", { table, tableCode })))) {
          refused(reply, 403, 429);
          assert.equal(reply.body.token, undefined);
        }
      }
      refused(await outsider.order(), 401);
      const after = (await staff.get("staff")).body;
      assert.deepEqual([after.sessions.length, after.orders.length], [before.sessions.length, before.orders.length]);
      return "60 tries at 12 tables";
    });
    await check("QR", "a guest who guesses codes cannot keep others from sitting down", async () => {
      const prankster = new Client();
      const replies = [];
      for (let attempt = 0; attempt < 40; attempt++) replies.push((await prankster.post("session", { table: 3, tableCode: `GUESS${100 + attempt}` })).status);
      assert.ok(replies.includes(429) && !replies.includes(200));
      await Promise.all([1, 3, 6, 12].map((table) => new Client().sit(table)));
    });
    await check("QR", "a photographed card can be cancelled, and scanning hides the code", async () => {
      assert.equal(await phone.run("location.href"), `${site}/dine?table=5`);
      const seated = await new Client().sit(10);
      const old = codes[10];
      await staff.ok("tableCodeChange", { table: 10 });
      codes = (await staff.get("staff")).body.tableCodes;
      refused(await new Client("203.0.113.81").post("session", { table: 10, tableCode: old }), 403);
      await new Client().sit(10);
      refused(await seated.get("state"), 200);
    });

    await check("all", "protective headers on every page and reply", async () => {
      const visitor = new Client();
      const files = readdirSync("dist/client", { recursive: true }).map((name) => `/${String(name).replaceAll("\\", "/")}`);
      const [photo, script] = [/^\/images\/.*\.(jpg|webp|png)$/, /\.js$/].map((shape) => files.find((name) => shape.test(name)));
      const pages = ["/", "/dine", "/staff", "/privacy", "/nothing-here"];
      const others = ["/api/restaurant?action=menu", "/api/nothing", "/staff/", "/%E0%A4%A", "/__vinext/prerender/readiness", `/_next/image?url=${encodeURIComponent(photo)}&w=640&q=75`];
      for (const path of [...pages, ...others, photo, script]) {
        const { headers } = await visitor.http(path, { headers: { origin: path.startsWith("/api") ? site : "https://evil.example" } });
        assert.equal(headers.get("access-control-allow-origin"), null, `${path} may be read by other websites`);
        const missing = ["content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy", "strict-transport-security", "permissions-policy", "cross-origin-opener-policy"].filter((name) => !headers.get(name) && !(name === "content-security-policy" && [photo, script].includes(path)));
        assert.deepEqual(missing, [], `${path} is missing ${missing.join(", ")}`);
        assert.equal(headers.get("x-powered-by"), null);
      }
      return `${pages.length} pages, ${others.length} other replies, a photo and a script`;
    });
    await check("all", "other websites, and tools that write to pages, are turned away at the door", async () => {
      const visitor = new Client("203.0.113.82");
      const form = new FormData();
      form.append("0", '{"then":"$1:__proto__:then"}');
      for (const path of ["/", "/dine", "/staff", "/nothing-here"])
        for (const init of [{ method: "POST", body: "x=1" }, { method: "POST", headers: { "next-action": "a".repeat(40) }, body: form }, { method: "PUT", body: "x" }, { method: "OPTIONS" }])
          refused(await visitor.http(path, init), 405);
      for (const path of ["/api/restaurant?action=menu", "/api/restaurant?action=staff", "/api/payments/razorpay"]) {
        const origin = "https://evil.example";
        refused(await visitor.http(path, { headers: { origin } }), 403);
        refused(await visitor.http(path, { method: "POST", headers: { origin, "content-type": "application/json" }, body: "{}" }), 403);
        const asked = await visitor.http(path, { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } });
        assert.deepEqual([asked.status, asked.headers.get("access-control-allow-origin")], [405, null]);
      }
    });
    await check("all", "a flood from one connection is slowed down, and nobody else notices", async () => {
      const flood = new Client("203.0.113.83");
      const counts = {};
      let left = CEILING * 2 + 100; // more than one minute's worth, even if a new minute starts halfway
      await Promise.all(Array.from({ length: 40 }, async () => {
        while (left-- > 0) {
          const { status } = await flood.http("/api/restaurant?action=none");
          counts[status] = (counts[status] ?? 0) + 1;
        }
      }));
      assert.ok(counts[429] > 0, `no request was refused: ${JSON.stringify(counts)}`);
      for (const path of ["/", "/api/restaurant?action=menu"]) refused(await new Client().http(path), 200);
      return `${counts[404]} answered, ${counts[429]} refused`;
    });
  }
  await check("all", "no attack caused a server error", () => assert.equal(serverErrors, 0));
  console.log(`\n${broken.length ? `${broken.length} BROKEN: ${broken.join("; ")}` : "Every attack was stopped."}  (${Math.round((Date.now() - started) / 1000)} s)`);
} finally {
  await browser.close();
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"]);
  else server.kill();
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  rmSync(config, { force: true });
}
process.exit(Math.max(broken.length ? 1 : 0, await beside));
