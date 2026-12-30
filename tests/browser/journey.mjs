// The whole evening in real browsers: two guest phones and the staff desk, against a throwaway database.
//   npm run test:browser                 baseline
//   npm run test:browser -- --features   the same journey with the later features switched on
//   --database file.sql                  start from a restored backup instead of an empty database
//   --shots                              also save comparison screens to docs/screens
//   --part table | house | party         run one part only: the meal at the table, the home, booking and staff desk,
//                                        or four phones that share one table with "sharedtable" switched on
// Without --part all parts run side by side, each with its own server, browser and database.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { openBrowser } from "./driver.mjs";
import { readQr, sampleImage } from "./read-qr.mjs";

const has = (flag) => process.argv.includes(flag);
const value = (flag) => (has(flag) ? process.argv[process.argv.indexOf(flag) + 1] : null);
const part = value("--part");
const features = [has("--features") && "arrival,waitlist,preorders,service", part === "party" && "sharedtable"].filter(Boolean).join(",");
const firstPort = Number(value("--port") ?? (has("--features") ? 8789 : 8788));
if (!part) {
  // A restored backup already has guests at its tables, so the four phones start from an empty restaurant.
  const halves = ["table", "house", ...(value("--database") ? [] : ["party"])].map((name) => new Promise((done) => spawn(process.execPath, [...process.argv.slice(1), "--part", name], { stdio: "inherit" }).on("exit", (code) => done(code ?? 1))));
  process.exit(Math.max(...(await Promise.all(halves))));
}
const isFree = (candidate) =>
  new Promise((done) => {
    const probe = createServer().once("error", () => done(false));
    probe.listen(candidate, "127.0.0.1", () => probe.close(() => done(true)));
  });
// Another program may already use a port, so each half takes the first free one in its own range.
let port = firstPort + { table: 0, house: 100, party: 200 }[part];
while (!(await isFree(port))) port += 3;
const site = `http://127.0.0.1:${port}`;
const work = `${process.cwd().replaceAll("\\", "/")}/.wrangler/journey-${port}`;
const results = `test-results/journey-${has("--features") ? "features" : value("--database") ? "restored" : "baseline"}/${part}`;
const staffKey = randomBytes(24).toString("base64url");
const report = { site: "built application", features: features || "off", part, browser: "", steps: [], audit: {}, performance: {} };

if (!existsSync("dist/server/wrangler.json")) throw new Error("Run `npm run build` first.");
for (const folder of [work, results]) {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
}
const wrangler = (...args) => {
  const { status, stdout, stderr } = spawnSync(`node node_modules/wrangler/bin/wrangler.js ${args.join(" ")} --persist-to ${work}/state`, { shell: true, encoding: "utf8", env: { ...process.env, CI: "1" }, maxBuffer: 1 << 26 });
  if (status !== 0) throw new Error(stdout + stderr);
  return stdout;
};
if (!value("--database")) {
  // One file loads three times faster than the migration command, which `npm run setup` exercises separately.
  const parts = [...readdirSync("migrations").sort().map((name) => `migrations/${name}`), "seed/catalog.sql"];
  writeFileSync(`${work}/start.sql`, parts.map((name) => readFileSync(name, "utf8")).join("\n"));
}
wrangler("d1", "execute", "DB", "--local", "--file", value("--database") ?? `${work}/start.sql`);
writeFileSync(`${work}/vars`, `ENVIRONMENT=staging\nSTAFF_ACCESS_KEY=${staffKey}\nOPERATIONS_FEATURES=${features}\n`);
const log = [];
const started = Date.now();
const server = spawn(`node node_modules/wrangler/bin/wrangler.js dev --config dist/server/wrangler.json --port ${port} --ip 127.0.0.1 --persist-to ${work}/state --env-file ${work}/vars --show-interactive-dev-session=false`, { shell: true, env: { ...process.env, CI: "1" } });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => log.push(String(chunk)));
const stopServer = () => (process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"]) : server.kill());

const browser = await openBrowser(`${work}/browser`);
report.browser = browser.version;
let pages = [];
const step = async (task, name, run) => {
  const start = Date.now();
  try {
    await run();
  } catch (error) {
    for (const page of pages) await page.screenshot(`${results}/failed-${page.name}.jpg`).catch(() => undefined);
    throw new Error(`${task} ${name}\n${error.stack}`);
  }
  report.steps.push({ task, name, ms: Date.now() - start });
  console.log(`ok  ${part}  ${task.padEnd(16)} ${name}`);
};
const only = (name) => (part === name ? step : async () => undefined);
const [tableStep, houseStep, partyStep] = [only("table"), only("house"), only("party")];
/** Looks for sideways scrolling, cut-off text, missing names and weak contrast at each width. */
const audit = async (page, screen, widths = [320, 360, 390, 768, 1024, 1440], later = false) => {
  // The other two runs show the same screens, so the baseline run checks them once for all.
  if ((has("--features") || value("--database")) && !later) return;
  const before = page.width;
  for (const width of widths) {
    await page.resize(width);
    const found = await page.run(() => new Promise((done) => requestAnimationFrame(() => setTimeout(() => done(window.__t.audit()), 260))));
    for (const problem of found) (report.audit[`${screen}: ${problem}`] ??= []).push(width);
    if (has("--shots") && [390, 768, 1440].includes(width)) await page.screenshot(`docs/screens/${screen.replaceAll(" ", "-")}-${width}.jpg`);
  }
  await page.resize(before);
};
/** Reads the throwaway database file directly, which is much quicker than asking Wrangler. */
const count = (sql) => {
  const folder = `${work}/state/v3/d1/miniflare-D1DatabaseObject`;
  const file = readdirSync(folder).find((name) => name.endsWith(".sqlite") && name !== "metadata.sqlite");
  const database = new DatabaseSync(`${folder}/${file}`, { readOnly: true });
  const row = database.prepare(sql).get();
  database.close();
  return Object.values(row)[0];
};

/** What the QR code on a table's card opens. The codes exist once staff have opened the desk. */
const tableCode = (table) => count(`SELECT code FROM table_codes WHERE table_number = ${table}`);
const card = (table) => `${site}/dine?table=${table}#${tableCode(table)}`;

try {
  for (const end = Date.now() + 40_000; ; ) {
    if (await fetch(`${site}/privacy`).then((reply) => reply.ok, () => false)) break;
    if (Date.now() > end) throw new Error(`The server did not start.\n${log.join("")}`);
    await new Promise((done) => setTimeout(done, 200));
  }
  console.log(`Server and browser ready for ${part} in ${Date.now() - started} ms.`);
  const asha = await browser.page("asha", 390, 844);
  const ravi = await browser.page("ravi", 360, 780);
  const staff = await browser.page("staff", 1440, 900);
  pages = [asha, ravi, staff];
  // Two more guests, and the phone one of them changes to.
  const [priya, rohit, secondPhone] = part === "party" ? await Promise.all([["priya", 412, 915], ["rohit", 320, 640], ["ravi-new-phone", 390, 844]].map((phone) => browser.page(...phone))) : [];
  if (part === "party") pages.push(priya, rohit, secondPhone);
  const startOrders = count("SELECT COUNT(*) FROM orders");
  const startRequests = count("SELECT COUNT(*) FROM service_requests");
  const startOccupied = count("SELECT COUNT(*) FROM table_occupancy");
  const startSettled = count("SELECT COALESCE(SUM(amount_paise), 0) FROM settlements");
  const section = (label) => staff.click(label, "nav");
  let invite = "";

  await tableStep("12.4", "first load on a slow phone connection", async () => {
    await asha.network({ latency: 150, kilobits: 1600 });
    await asha.goto(`${site}/dine`);
    if (has("--shots")) await asha.screenshot("docs/screens/menu-loading-390.jpg");
    await asha.until("document.querySelectorAll('.dine-dish-card').length === 24", "24 dishes");
    const { lcp, cls } = await asha.run(() => new Promise((done) => setTimeout(() => done({ lcp: window.__lcp, cls: window.__cls }), 1500)));
    const images = asha.requests.filter((request) => request.type === "Image");
    report.performance.dine = {
      largestPaintMs: Math.round(lcp),
      layoutShift: Number(cls.toFixed(3)),
      kilobytes: Math.round(asha.requests.reduce((sum, request) => sum + request.bytes, 0) / 1024),
      photosLoaded: images.length,
    };
    assert.ok(cls < 0.1, `layout moved by ${cls}`);
    assert.ok(images.length < 24, `${images.length} photos loaded before scrolling`);
    await asha.network({});
  });

  await houseStep("04.1, 12.2", "home links, mobile menu by keyboard", async () => {
    await asha.goto(site);
    report.performance.home = await asha.run(() => new Promise((done) => setTimeout(() => done({ largestPaintMs: Math.round(window.__lcp), layoutShift: Number(window.__cls.toFixed(3)) }), 800)));
    await audit(asha, "home");
    await asha.run(() => document.querySelector("header button[aria-expanded]").focus());
    await asha.key("Enter");
    await asha.until("document.querySelector('header button[aria-expanded=true]')", "open menu");
    await asha.key("Escape");
    await asha.until("document.activeElement === document.querySelector('header button[aria-expanded=false]')", "focus back on the menu button");
    await asha.click("Dine with us");
    await asha.until("location.pathname === '/dine'", "the diner page");
  });

  await houseStep("01.1, 04.3, 05.4", "deep links, category cards and Back", async () => {
    for (const anchor of ["story", "photos", "visit"]) {
      // The query makes each one a fresh page load, as when the link is opened from a message.
      await ravi.goto(`${site}/?from=${anchor}#${anchor}`);
      await ravi.until(`Math.abs(document.getElementById("${anchor}").getBoundingClientRect().top) < innerHeight / 2`, `#${anchor} in view`);
    }
    for (const category of ["Starters", "Biryani", "Desserts"]) {
      await ravi.goto(site);
      const place = await ravi.run((name) => {
        const card = document.querySelector(`a[href="/dine?category=${name}"]`);
        card.scrollIntoView({ block: "center", behavior: "instant" });
        return { x: card.getBoundingClientRect().x + 60, y: card.getBoundingClientRect().y + 60, scroll: scrollY };
      }, category);
      await new Promise((done) => setTimeout(done, 150));
      await ravi.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: place.x, y: place.y }] });
      await ravi.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await ravi.until("location.pathname === '/dine' && document.querySelector('.dine-dish-card')", `${category} dishes`);
      assert.equal(await ravi.run(() => window.__t.clean(document.querySelector(".dine-categories .active, .dine-categories [aria-pressed=true]").textContent)), category);
      await ravi.run(() => history.back());
      await ravi.until(`location.pathname === "/" && Math.abs(scrollY - ${place.scroll}) < 80`, "the earlier place on the homepage");
    }
    const links = await ravi.run(() => [...document.querySelectorAll("a[href]")].map((link) => link.href));
    assert.ok(links.includes("tel:+919128818825") && links.some((link) => /maps/.test(link)), "phone and map links");
    await ravi.run(() => document.querySelector("main button[aria-expanded][aria-controls], .faq button, main button[aria-expanded]").focus());
    const before = await ravi.run(() => document.activeElement.getAttribute("aria-expanded"));
    await ravi.key("Enter");
    await ravi.until(`document.activeElement.getAttribute("aria-expanded") !== "${before}"`, "the question to open by keyboard");
  });

  await houseStep("05.5, 05.6", "filters and pages reach all 265 dishes", async () => {
    await asha.goto(`${site}/dine`);
    await asha.click("Just browsing the menu");
    await asha.until("document.querySelectorAll('.dine-dish-card').length > 0", "dishes");
    const dishes = () => asha.run(() => document.querySelectorAll(".dine-dish-card").length);
    assert.equal(await dishes(), 24);
    for (let presses = 1; presses <= 11; presses++) {
      await asha.click("Show more");
      await asha.until(`document.querySelectorAll('.dine-dish-card').length === ${Math.min(265, 24 * (presses + 1))}`, `page ${presses + 1}`);
    }
    assert.equal(await asha.run(() => Boolean(window.__t.button("Show more"))), false);
    // Every picture is still there. Only the 48 that are not photos carry a label.
    assert.deepEqual(
      await asha.run(() => [document.querySelectorAll(".dine-dish-image img").length, [...new Set([...document.querySelectorAll(".dine-food-photo-label")].map((label) => label.textContent))], document.querySelectorAll(".dine-food-photo-label").length]),
      [265, ["AI-generated serving illustration"], 48],
    );
    const shown = () => asha.run(() => Number(/(\d+) of 265/.exec(document.querySelector("main").innerText)?.[1] ?? /of (\d+) dishes/.exec(document.querySelector("main").innerText)?.[1]));
    const all = await shown();
    await asha.click("Biryani", ".dine-categories");
    const biryani = await shown();
    await asha.fill("Veg only", true);
    const vegetarian = await shown();
    assert.ok(all === 265 && biryani < all && vegetarian < biryani && vegetarian > 0, `${all} > ${biryani} > ${vegetarian}`);
    await asha.fill("Veg only", false);
    assert.equal(await shown(), biryani);
    await asha.click("All dishes", ".dine-categories");
    assert.equal(await shown(), 265);
    await audit(asha, "menu");
    await asha.fill("Search dishes", "zzzz");
    await asha.until("document.querySelectorAll('.dine-dish-card').length === 0", "no results");
    await audit(asha, "menu no results");
  });

  await step("07.1, 12.3", "staff sign-in refuses a wrong key", async () => {
    await staff.goto(`${site}/staff`);
    if (part === "house") await audit(staff, "staff sign-in");
    await staff.fill("Staff access key", "wrong-key-wrong-key");
    await staff.click("Sign in securely");
    await staff.until("document.querySelector('.staff-alert')", "a refusal");
    await staff.fill("Staff access key", staffKey);
    await staff.click("Sign in securely");
    await staff.see("ORCHID / OPERATIONS");
  });

  await tableStep("06.1", "all 12 printed codes open their own table", async () => {
    await section("Table QR codes");
    await staff.until("document.querySelectorAll('.staff-qr-card img').length === 12", "12 codes");
    for (let table = 1; table <= 12; table++) assert.equal(readQr(await staff.run(sampleImage, `QR code for table ${table}`)), card(table));
    await audit(staff, "staff qr codes");
    const printed = await staff.printView(`${results}/print-qr-cards.jpg`);
    assert.ok(printed.includes("Table 12") && printed.includes(tableCode(12).slice(0, 4)) && !/Copy table link|Replace code|Sign out|Refresh/.test(printed), printed);
    await staff.pdf(`${results}/qr-cards.pdf`);
  });

  await tableStep("06.2, 12.3", "nobody can sit down without the table's card", async () => {
    const visits = count("SELECT COUNT(*) FROM visits");
    await ravi.goto(`${site}/dine?table=6`);
    await audit(ravi, "table dialog without a scan");
    for (const wrong of ["", tableCode(7)]) {
      if (wrong) await ravi.fill("Table code", wrong);
      await ravi.sends('"action":"session"', () => ravi.click("Take a seat", "[role=dialog]"));
      await ravi.until("document.querySelector('[role=dialog] [role=alert]')", "a refusal without the right code");
    }
    assert.equal(count("SELECT COUNT(*) FROM visits"), visits);
    await ravi.fill("Table code", `${tableCode(6).slice(0, 4)} ${tableCode(6).slice(4)}`.toLowerCase());
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.until("!document.querySelector('[role=dialog]')", "a seat with the typed code");
    // Staff replace a card that was photographed. The old one stops, and scanning the new one in the same tab works.
    const old = card(9);
    await staff.sends("tableCodeChange", () => staff.click("Replace code", ".staff-qr-card:nth-child(9)"));
    await staff.see("Table 9 has a new code");
    assert.notEqual(card(9), old);
    await staff.until(`document.querySelector(".staff-qr-card:nth-child(9) a").href === ${JSON.stringify(card(9))}`, "the new link on the card");
    await ravi.goto(old);
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.see("not valid for table 9", "[role=dialog]");
    await ravi.goto(card(9));
    await ravi.until("!__t.field('Table code', '[role=dialog]')", "the scan to be recognised");
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.until("!document.querySelector('[role=dialog]')", "a seat with the new card");
    // The browser logs each refusal. These three were meant to happen, any other one fails the run.
    const refusals = ravi.problems.filter((problem) => problem.includes("status of 403"));
    assert.equal(refusals.length, 3, refusals.join("\n"));
    ravi.problems = ravi.problems.filter((problem) => !refusals.includes(problem));
  });

  await tableStep("06.2, 06.3", "browsing sends nothing, then two guests share one bill", async () => {
    await asha.goto(card(4));
    await asha.see("A place at your table.", "[role=dialog]");
    assert.equal(await asha.run("location.href"), `${site}/dine?table=4`, "the code stayed in the address bar");
    assert.equal(await asha.run("!!__t.field('Table code', '[role=dialog]')"), false, "a guest who scanned was asked for the code");
    await audit(asha, "table dialog");
    await asha.click("Just browsing the menu");
    await asha.click("At your service");
    await asha.click("Call the waiter");
    await asha.see("A place at your table.");
    assert.equal(count("SELECT COUNT(*) FROM service_requests"), startRequests);
    await asha.click("Take a seat", "[role=dialog]");
    await asha.until("!document.querySelector('[role=dialog]')", "seat taken");
    assert.equal(await asha.run("location.href"), `${site}/dine?table=4`, "the code came back to the address bar");
    await asha.click("Share a bill");
    await asha.click("Create a shared bill invite", "[role=dialog]");
    invite = await asha.until(() => document.querySelector(".dine-game-code strong")?.textContent, "an invite code");
    await asha.key("Escape");
    await asha.until("document.activeElement.textContent.includes('Share a bill')", "focus back on the shortcut");
    await ravi.goto(card(5));
    await ravi.fill("Shared bill invite code", invite);
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.until("document.querySelector('[role=dialog] [role=alert]')", "a refusal at the wrong table");
    await ravi.fill("Table number", "4");
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.until("!document.querySelector('[role=dialog]')", "seat taken");
  });

  await tableStep("06.4, 06.6", "an order survives a dropped connection and is stored once", async () => {
    await asha.click("The menu");
    await asha.fill("Search dishes", "paneer biryani");
    await asha.run(() => window.__t.button("Customize and add Paneer Biryani").focus());
    await asha.key("Enter");
    await asha.until("document.querySelector('[role=dialog]')", "the dish to open by keyboard");
    for (let presses = 0; presses < 25; presses++) {
      await asha.key("Tab", presses % 9 === 8 ? 8 : 0);
      assert.ok(await asha.run(() => document.querySelector("[role=dialog]").contains(document.activeElement)), "Tab left the dialog");
    }
    await asha.key("Escape");
    await asha.until("__t.name(document.activeElement).startsWith('Customize and add Paneer Biryani')", "focus back on the dish");
    await asha.click("Customize and add Paneer Biryani");
    await audit(asha, "dish");
    await asha.fill("hot", true, "[role=dialog]");
    await asha.run(() => document.querySelector("[role=dialog] textarea").focus());
    await asha.send("Input.insertText", { text: "Less oil please" });
    await asha.click("Increase quantity", "[role=dialog]");
    await asha.click("Add to your order · ₹996.00", "[role=dialog]");
    // With the basket bar showing, the last dish on the page must still be reachable.
    await asha.run(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    const reachable = await asha.run(() => {
      const box = [...document.querySelectorAll(".dine-dish-card button[aria-label^='Customize']")].at(-1);
      box.scrollIntoView({ block: "end", behavior: "instant" });
      scrollBy({ top: 120, behavior: "instant" });
      const { x, y, width, height } = box.getBoundingClientRect();
      return box.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    assert.ok(reachable, "the basket bar covers the last dish");
    await asha.click("2 items");
    await audit(asha, "cart", [320, 360, 390]);
    await asha.offline(true);
    await asha.click("Send order to staff", "[role=dialog]");
    // The message must be readable in the open basket, not only on the page hidden behind it.
    await asha.until(() => {
      const box = document.querySelector("[role=dialog] [role=alert]")?.getBoundingClientRect();
      return box && box.top >= 0 && box.bottom <= innerHeight;
    }, "a connection error inside the basket");
    await asha.see("Check your connection", "[role=dialog]");
    assert.ok((await asha.text("[role=dialog]")).includes("Paneer Biryani"), "the draft was lost");
    await audit(asha, "order not sent", [320, 360, 390]);
    await asha.offline(false);
    await asha.click("Send order to staff", "[role=dialog]", 2);
    await asha.until("!document.querySelector('[role=dialog]')", "an accepted order");
    await asha.click("Your meal");
    await asha.see("The team has your order.");
    assert.equal(count("SELECT COUNT(*) FROM orders"), startOrders + 1);
  });

  await tableStep("06.5", "the second phone keeps its own cart on the same bill", async () => {
    await ravi.fill("Search dishes", "rasgulla");
    await ravi.click("Customize and add Rasgulla");
    await ravi.click("Add to your order", "[role=dialog]");
    await ravi.click("1 item");
    await ravi.click("Send order to staff", "[role=dialog]");
    await ravi.until("!document.querySelector('[role=dialog]')", "an accepted order");
    await ravi.click("Your meal");
    await ravi.see("Paneer Biryani");
    await ravi.see("Rasgulla");
  });

  await tableStep("07.3, 07.4, 07.5", "kitchen, stations and the guest's countdown", async () => {
    await section("Floor overview");
    await audit(staff, "staff floor");
    await section("Incoming orders");
    await staff.see("Less oil please");
    await audit(staff, "staff orders");
    for (let left = 2; left > 0; left--) {
      await staff.run(() => document.querySelector(".staff-eta-field input").focus());
      await staff.send("Input.insertText", { text: "12" });
      await staff.click("Send to kitchen", "main");
      await staff.until(`[...document.querySelectorAll('main button')].filter(b => __t.clean(b.textContent) === 'Send to kitchen').length === ${left - 1}`, "the order to move on");
    }
    await asha.see("A little kitchen magic.");
    await asha.reload();
    await asha.click("Your meal");
    await asha.see("A little kitchen magic.");
    await audit(asha, "meal");
    await section("Kitchen");
    await staff.see("Mark station ready");
    await audit(staff, "staff kitchen");
    for (let left = 2; left > 0; left--) {
      await staff.click("Mark all stations ready", "main");
      await staff.until(`[...document.querySelectorAll('main button')].filter(b => __t.clean(b.textContent) === 'Mark all stations ready').length === ${left - 1}`, "ready");
    }
    for (let left = 2; left > 0; left--) {
      await staff.click("Mark served", "main");
      await staff.until(`[...document.querySelectorAll('main button')].filter(b => __t.clean(b.textContent) === 'Mark served').length === ${left - 1}`, "served");
    }
    await asha.see("Enjoy every bite.");
    await ravi.see("Enjoy every bite.");
  });

  await tableStep("09.1", "all five shortcuts open from both tabs on a phone and a desktop", async () => {
    const titles = { "Wi-Fi": "Stay a little connected.", Rewards: "A little thank you.", "Table games": "Friendly competition.", "Spice Quiz": "Spice Quiz", "Share a bill": "Share your table’s bill." };
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await asha.resize(width, height);
      for (const tab of ["Your meal", "At your service"]) {
        await asha.click(tab);
        for (const [label, title] of Object.entries(titles)) {
          await asha.click(label, ".dine-while");
          await asha.see(title, "[role=dialog]");
          await asha.key("Escape");
          await asha.until("!document.querySelector('[role=dialog]')", `${label} to close`);
        }
      }
    }
  });

  await tableStep("07.7", "a water request reaches the right table and clears", async () => {
    await ravi.click("At your service");
    await ravi.click("Some water, please");
    await section("Guest requests");
    await staff.see("water");
    await staff.see("TABLE 4");
    await audit(staff, "staff requests");
    await audit(ravi, "service");
    await staff.click("Resolve", "main");
    await staff.see("Everyone is taken care of");
    await ravi.gone("Request sent"); // The guest's own page clears with its next refresh.
  });

  if (has("--features"))
    await tableStep("07.6, 12.4", "a late reply changes nothing and a hidden tab stays quiet", async () => {
      await ravi.click("At your service");
      // The next status reply is read from the server now but handed to the page only when released.
      await ravi.run(() => {
        const real = window.fetch;
        let held = false;
        window.__state = 0;
        window.fetch = async (input, init) => {
          const isState = String(input).includes("action=state");
          if (isState) window.__state++;
          const reply = await real(input, init);
          if (isState && !held) {
            held = true;
            window.__held = true;
            await new Promise((release) => (window.__release = release));
          }
          return reply;
        };
      });
      await ravi.until("window.__held", "a status reply to hold back");
      await ravi.click("Extra napkins");
      await ravi.see("Request sent");
      await ravi.run(() => window.__release());
      await new Promise((done) => setTimeout(done, 300));
      assert.ok((await ravi.text("main")).includes("Request sent"), "an older reply replaced a newer one");
      const hide = (hidden) =>
        ravi.run((next) => {
          Object.defineProperty(document, "hidden", { configurable: true, value: next });
          document.dispatchEvent(new Event("visibilitychange"));
          window.__state = 0;
        }, hidden);
      await hide(true);
      await new Promise((done) => setTimeout(done, 5600));
      assert.equal(await ravi.run("window.__state"), 0);
      await ravi.run(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: false });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await ravi.until("window.__state === 1", "a refresh on return", 1500);
    });

  await tableStep("08.1, 08.2", "tip, split by dish and exact balances", async () => {
    await asha.click("Your bill");
    await audit(asha, "bill");
    await asha.click("10%");
    await asha.fill("Split equally", "2");
    await asha.click("Set up individual payments");
    await asha.fill("Guest 1 name", "Asha");
    await asha.fill("Guest 2 name", "Ravi");
    await asha.fill("How to divide it", "dish");
    await asha.fill("1 × Rasgulla", "1");
    await asha.click("Create separate balances");
    await asha.see("₹1,095.60");
    await asha.see("₹126.50");
    await asha.click("Request cash collection for Asha");
    await ravi.click("Your bill");
    await ravi.click("Request cash collection for Ravi");
  });

  await tableStep("08.3", "staff confirm each share once", async () => {
    await section("Payments");
    await staff.see("Ravi");
    await audit(staff, "staff payments");
    await staff.click("Confirm this share received", "main");
    await staff.until("[...document.querySelectorAll('main button')].filter(b => __t.clean(b.textContent) === 'Confirm this share received').length === 1", "one share left");
    await asha.see("Remaining table balance: ₹126.50");
    await staff.click("Confirm this share received", "main", 2);
    for (const phone of [asha, ravi]) await phone.see("Thank you for sharing your table.");
    assert.equal(count("SELECT SUM(amount_paise) FROM settlements"), startSettled + 122_210);
  });

  await tableStep("08.7", "receipt, print view and feedback", async () => {
    const receipt = await asha.run(async () => {
      const { token } = JSON.parse(localStorage["orchid.guest.v1"]);
      return (await fetch("/api/restaurant?action=receipt", { headers: { Authorization: `Bearer ${token}` } })).text();
    });
    for (const line of ["Paneer Biryani", "Rasgulla", "Rs 1,222.10", "Asha (paid)", "Ravi (paid)"]) assert.ok(receipt.includes(line), line);
    const printed = await asha.printView(`${results}/print-bill.jpg`);
    assert.ok(printed.includes("₹1,222.10") && !printed.includes("Save feedback"), printed);
    await audit(asha, "bill paid");
    await asha.run(() => document.querySelector("main textarea").focus());
    await asha.send("Input.insertText", { text: "Lovely evening" });
    await asha.click("Save feedback");
    await asha.see("Your feedback has been saved.");
  });

  await tableStep("12.4", "response times with the evening's data", async () => {
    const read = (page, action) =>
      page.run(async (name) => {
        const times = [];
        for (let index = 0; index < 30; index++) {
          const start = performance.now();
          const reply = await fetch(`/api/restaurant?action=${name}`, { cache: "no-store" });
          await reply.text();
          if (!reply.ok) throw new Error(`${name}: ${reply.status}`);
          times.push(performance.now() - start);
        }
        times.sort((a, b) => a - b);
        return { middleMs: Math.round(times[14]), slowMs: Math.round(times[28]) };
      }, action);
    report.performance.api = { menu: await read(asha, "menu"), staff: await read(staff, "staff") };
    for (const [name, { slowMs }] of Object.entries(report.performance.api)) assert.ok(slowMs < 1500, `${name} took ${slowMs} ms`);
  });

  await tableStep("08.7", "closing the visit ends both phones' access", async () => {
    await staff.click("Close guest session", "main");
    for (const phone of [asha, ravi]) await phone.see("Your table session has ended");
    await asha.reload();
    await asha.goto(card(4));
    await asha.click("Take a seat", "[role=dialog]");
    await asha.until("!document.querySelector('[role=dialog]')", "a new visit");
    await asha.click("Your meal");
    assert.ok(!(await asha.text("main")).includes("Paneer Biryani"), "an old order is visible in a new visit");
  });

  const tomorrow = new Date(Date.now() + 5.5 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
  let reference = "";
  await houseStep("10.2", "bookings stay closed until staff open them", async () => {
    if (!value("--database")) {
      await ravi.goto(site);
      await ravi.run(() => window.__t.button("Book a table", "main").click());
      await ravi.see("Online bookings are closed", "dialog");
      await audit(ravi, "booking closed", [320, 360, 390]);
    }
    await section("Reservations");
    await staff.click("Booking settings and tables", "main");
    await audit(staff, "staff reservations");
    await staff.fill("Accept reservations", true);
    await staff.click("Save settings", "main");
    await staff.see("Booking settings saved.");
  });

  await houseStep("10.1, 10.5", "book, then reschedule", async () => {
    await ravi.goto(site);
    await ravi.run(() => window.__t.button("Book a table", "main").click());
    await ravi.fill("Reservation date", tomorrow, "dialog");
    await ravi.sends('"guests":4', () => ravi.fill("Guests", 4, "dialog"));
    await ravi.fill("Available times", "660", "dialog");
    await ravi.fill("Name", "Ravi Test", "dialog");
    await ravi.fill("Mobile number", "12", "dialog");
    await ravi.click("Reserve table", "dialog");
    assert.equal(await ravi.run(() => document.querySelector("dialog [name=phone]").validity.valid), false);
    await ravi.fill("Mobile number", "9000000001", "dialog");
    await audit(ravi, "booking");
    await ravi.offline(true);
    await ravi.click("Reserve table", "dialog");
    await ravi.until("document.querySelector('dialog [role=alert]')", "a connection error");
    await ravi.see("Check your connection", "dialog");
    await ravi.offline(false);
    await ravi.click("Reserve table", "dialog");
    reference = await ravi.until(() => /RES-\w+/.exec(document.querySelector("dialog").innerText)?.[0], "a booking reference");
    await ravi.see("11:00 IST", "dialog");
    await ravi.sends("reservationSlots", () => ravi.click("Reschedule", "dialog"));
    await ravi.fill("Available times", "780", "dialog");
    await ravi.click("Save new time", "dialog");
    await ravi.see("13:00 IST", "dialog");
    await audit(ravi, "booking made", [320, 360, 390]);
    await ravi.key("Escape");
    await ravi.until("!document.querySelector('dialog[open]')", "the dialog to close");
  });

  await houseStep("10.6", "staff confirm, seat and complete the booking", async () => {
    await staff.fill("Search name, phone or reference", reference);
    await staff.click("Refresh", ".reservation-admin");
    for (const status of ["confirmed", "seated", "completed"]) {
      await staff.until(`document.querySelector('.reservation-admin article')?.innerText.includes(${JSON.stringify(reference)})`, "the booking");
      await staff.click(status, ".reservation-admin article");
      await staff.until(`document.querySelector('.reservation-admin article')?.innerText.includes('· ${status}')`, status);
    }
    assert.equal(count("SELECT COUNT(*) FROM table_occupancy"), startOccupied);
  });

  if (has("--features"))
    await houseStep("11", "later screens at every width", async () => {
      for (const label of ["Arrivals", "Waitlist", "Preorders"]) {
        await section(label);
        await audit(staff, `staff ${label.toLowerCase()}`, undefined, true);
      }
      await ravi.goto(`${site}/waitlist`);
      await audit(ravi, "waitlist", undefined, true);
      await ravi.goto(`${site}/arrive`);
      await audit(ravi, "arrive", undefined, true);
    });

  await houseStep("07.1", "menu editor, privacy page and sign-out", async () => {
    await section("Menu & pairings");
    await audit(staff, "staff menu");
    await ravi.goto(`${site}/privacy`);
    await audit(ravi, "privacy");
    await staff.click("Sign out");
    await staff.see("Sign in securely");
    assert.equal(await staff.run(() => fetch("/api/restaurant?action=staff").then((reply) => reply.status)), 401);
  });

  // Four phones at table 5. Numbers are made up, and a test copy shows the code instead of sending it.
  const PHONES = { Asha: "9800011101", Ravi: "9800022202", Priya: "9800033303", Rohit: "9800044404" };
  const phones = { Asha: asha, Ravi: ravi, Priya: priya, Rohit: rohit };
  const others = (name) => Object.keys(PHONES).filter((entry) => entry !== name);
  let personalKey = "";
  let kitchenKey = "";
  const readCode = (phone) => phone.until(() => /Your code is (\d{6})/.exec(document.querySelector("[role=dialog]")?.innerText)?.[1], "a code");
  const introduce = async (phone, name, table = 5) => {
    await phone.goto(card(table));
    // One phone's first request loses its cookie. The page must recover without asking the guest to refresh.
    if (name === "Priya")
      await phone.run(() => {
        const real = window.fetch;
        window.fetch = (input, init) => {
          if (init?.method !== "POST") return real(input, init);
          window.fetch = real;
          return real(input, { ...init, credentials: "omit" });
        };
      });
    await phone.fill("Your name", name, "[role=dialog]");
    await phone.fill("Mobile number", PHONES[name], "[role=dialog]");
    await phone.click("Send me a code", "[role=dialog]");
    const code = await readCode(phone);
    await phone.fill("Code", code, "[role=dialog]");
  };
  const choose = async (phone, dish, extra = async () => undefined) => {
    await phone.click("The menu");
    await phone.fill("Search dishes", dish.toLowerCase());
    await phone.click(`Customize and add ${dish}`);
    await extra();
    await phone.click("Add to your order", "[role=dialog]");
    await phone.click("1 item");
  };
  const send = async (phone, times = 1) => {
    await phone.click("Send order to staff", "[role=dialog]", times);
    await phone.until("!document.querySelector('[role=dialog]')", "an accepted order");
  };
  const total = (phone) => phone.run(() => document.querySelector(".dine-bill-total strong")?.textContent);

  await partyStep("staff logins", "the main key adds Kiran, who signs in with their own key", async () => {
    await section("Team");
    await staff.fill("Name", "Kiran", "main");
    await staff.click("Add", "main");
    personalKey = await staff.until(() => /[A-Z0-9]{4}(-[A-Z0-9]{4}){3}/.exec(document.querySelector(".staff-team-key")?.innerText)?.[0], "the new key");
    await audit(staff, "staff team");
    await staff.reload();
    await staff.see("ORCHID / OPERATIONS");
    await section("Team");
    await staff.see("added Kiran to the team");
    assert.ok(!(await staff.text()).includes(personalKey), "the key can be read again");
    await staff.click("Sign out");
    await staff.fill("Staff access key", personalKey);
    await staff.click("Sign in securely");
    await staff.see("Staff workspace · Kiran");
    assert.equal(await staff.run(() => Boolean(window.__t.button("Team", "nav"))), false);
  });

  await partyStep("host", "the first guest proves a number and opens the table", async () => {
    await asha.goto(card(5));
    await asha.fill("Your name", "Asha", "[role=dialog]");
    await audit(asha, "shared table sign in");
    await asha.fill("Mobile number", "12345", "[role=dialog]");
    await asha.click("Send me a code", "[role=dialog]");
    await asha.see("10-digit Indian mobile number", "[role=dialog]");
    await asha.fill("Mobile number", PHONES.Asha, "[role=dialog]");
    await asha.click("Send me a code", "[role=dialog]");
    const code = await readCode(asha);
    await audit(asha, "shared table code");
    await asha.fill("Code", code === "000000" ? "111111" : "000000", "[role=dialog]");
    await asha.click("Take a seat", "[role=dialog]");
    await asha.see("4 tries left", "[role=dialog]");
    assert.equal(count("SELECT COUNT(*) FROM visits"), 0);
    await asha.fill("Code", code, "[role=dialog]");
    await asha.click("Take a seat", "[role=dialog]");
    await asha.see("Welcome to table 5");
    // The wrong code was meant to be refused.
    asha.problems = asha.problems.filter((problem) => !problem.includes("status of 403"));
  });

  await partyStep("joining", "three phones scan at the same moment and wait for a yes", async () => {
    const waiting = others("Asha");
    await Promise.all(waiting.map((name) => introduce(phones[name], name)));
    const refused = priya.problems.filter((problem) => problem.includes("status of 403"));
    assert.equal(refused.length, 1, "only the request without a cookie is refused");
    priya.problems = priya.problems.filter((problem) => !refused.includes(problem));
    await Promise.all(waiting.map((name) => phones[name].click("Take a seat", "[role=dialog]")));
    for (const name of waiting) await phones[name].see("already has guests", "[role=dialog]");
    assert.equal(count("SELECT COUNT(*) FROM visits"), 1);
    assert.equal(count("SELECT COUNT(*) FROM join_requests WHERE status = 'waiting'"), 3);
    await audit(ravi, "shared table waiting");
    await ravi.reload();
    await ravi.see("already has guests", "[role=dialog]");
    for (const name of waiting) await asha.see(`${name} (mobile ending ${PHONES[name].slice(-4)})`);
    await audit(asha, "shared table join request");
    // The menu is long. The request must reach a host who is far down in it.
    await asha.run(() => window.scrollTo({ top: 6000, behavior: "instant" }));
    await asha.until(() => [...document.querySelectorAll(".dine-join")].every((entry) => entry.getBoundingClientRect().top >= 0 && entry.getBoundingClientRect().bottom <= innerHeight), "every request in view");
    if (has("--shots")) await asha.screenshot("docs/screens/shared-table-join-request-scrolled-390.jpg");
    // Somebody who gives up is not asked about any more.
    await priya.click("Stop waiting", "[role=dialog]");
    await asha.gone("Priya (mobile");
    assert.equal(count(`SELECT COUNT(*) FROM join_requests WHERE status = 'waiting' AND expires_at > ${Date.now()}`), 2);
    await priya.click("Take a seat", "[role=dialog]");
    await priya.see("already has guests", "[role=dialog]");
    await asha.see("Priya (mobile");
    await section("Guest requests");
    await staff.see("Waiting to join a table");
    await audit(staff, "staff shared table requests");
  });

  await partyStep("joining", "the host lets two in and staff let in the third", async () => {
    for (const name of ["Ravi", "Priya"]) {
      const place = await asha.run((who) => [...document.querySelectorAll(".dine-alert")].findIndex((entry) => entry.innerText.startsWith(who)) + 1, name);
      await asha.run((at) => document.querySelectorAll(".dine-alert").forEach((entry, index) => (entry.id = index + 1 === at ? "chosen" : "")), place);
      await asha.click("Let in", "#chosen");
      await phones[name].see("Welcome to table 5");
      await asha.gone(`${name} (mobile`);
    }
    await staff.until("[...document.querySelectorAll('.staff-joins article')].length === 1", "one guest left to answer");
    await staff.click("Let in", ".staff-joins");
    await rohit.see("Welcome to table 5");
    await asha.gone("would like to join");
    assert.equal(count("SELECT COUNT(*) FROM visit_members WHERE revoked_at IS NULL"), 4);
    assert.equal(count("SELECT COUNT(*) FROM visit_members WHERE role = 'host'"), 1);
  });

  await partyStep("ordering", "four guests order together, one of them through a dropped connection", async () => {
    await Promise.all([
      choose(asha, "Paneer Biryani"),
      choose(ravi, "Paneer Biryani"),
      choose(priya, "Rasgulla", async () => {
        await priya.run(() => document.querySelector("[role=dialog] textarea").focus());
        await priya.send("Input.insertText", { text: "Birthday surprise" });
      }),
      choose(rohit, "Rasgulla"),
    ]);
    // Each basket belongs to one phone. Nothing is on the bill before it is sent.
    assert.equal(count("SELECT COUNT(*) FROM orders"), 0);
    await ravi.offline(true);
    await ravi.click("Send order to staff", "[role=dialog]");
    await ravi.see("Check your connection", "[role=dialog]");
    await ravi.offline(false);
    await Promise.all([send(asha), send(ravi, 2), send(priya), send(rohit)]);
    assert.equal(count("SELECT COUNT(*) FROM orders"), 4);
    assert.equal(count("SELECT COUNT(DISTINCT member_id) FROM orders"), 4);
    // The page says when it cannot reach the restaurant, and stops saying it once it can.
    await rohit.offline(true);
    await rohit.see("Check your connection");
    await rohit.offline(false);
    await rohit.gone("Check your connection");
  });

  await partyStep("host view", "the host sees who ordered what, the others only their own dishes", async () => {
    for (const phone of Object.values(phones)) {
      await phone.click("Your meal");
      await phone.see("Table 5 · 4 guests");
      assert.equal(await phone.run(() => document.querySelectorAll(".dine-order-card").length), 1);
    }
    await asha.until("document.querySelectorAll('.dine-party tbody tr').length === 4", "four rows");
    const rows = await asha.run(() => [...document.querySelectorAll(".dine-party tbody tr")].map((row) => [...row.cells].map((cell) => window.__t.clean(cell.innerText))));
    const dishes = Object.fromEntries(rows.map(([who, what, quantity]) => [who, `${quantity} ${what.split(" full")[0]}`]));
    assert.deepEqual(dishes, { Asha: "1 Paneer Biryani", Ravi: "1 Paneer Biryani", Priya: "1 Rasgulla (2 Pcs)", Rohit: "1 Rasgulla (2 Pcs)" });
    for (const [name, phone] of Object.entries(phones)) {
      const everything = await phone.run(async () => {
        const { token } = JSON.parse(localStorage["orchid.guest.v1"]);
        return document.body.innerText + (await fetch("/api/restaurant?action=state", { headers: { Authorization: `Bearer ${token}` } }).then((reply) => reply.text()));
      });
      for (const other of others(name)) {
        assert.ok(!everything.includes(PHONES[other]) && !everything.includes(PHONES[other].slice(-4)), `${name} can read ${other}'s number`);
        if (name !== "Asha") assert.ok(!everything.includes(other), `${name} can read ${other}'s name`);
      }
      if (!["Asha", "Priya"].includes(name)) assert.ok(!everything.includes("Birthday"), `${name} can read a note`);
    }
    await audit(asha, "shared table host");
    await audit(ravi, "shared table guest");
    if (has("--shots"))
      for (const [phone, name] of [[asha, "host"], [ravi, "guest"]]) {
        for (const width of [390, 1440]) {
          await phone.resize(width);
          await phone.run(() => document.querySelector(".dine-party").scrollIntoView({ block: "center", behavior: "instant" }));
          await phone.screenshot(`docs/screens/shared-table-${name}-party-${width}.jpg`);
        }
        await phone.resize(390, 844);
      }
  });

  await partyStep("one bill", "every phone shows the same bill, with equal dishes on one row", async () => {
    for (const phone of Object.values(phones)) {
      await phone.click("Your bill");
      await phone.see("2 × Paneer Biryani");
      const rows = await phone.run(() => [...document.querySelectorAll(".dine-bill-order > div")].map((row) => window.__t.clean(row.innerText)));
      assert.equal(rows.length, 2, rows.join(" | "));
    }
    const totals = await Promise.all(Object.values(phones).map(total));
    assert.equal(new Set(totals).size, 1, totals.join());
    assert.equal(Number(totals[0].replace(/[₹,]/g, "")) * 100, count("SELECT SUM(total_paise) FROM orders"));
    await audit(asha, "shared table bill");
  });

  await partyStep("staff", "the desk names each guest, and a cancelled order leaves the bill", async () => {
    await section("Incoming orders");
    for (const name of Object.keys(PHONES)) await staff.see(`TABLE 5 · ${name}`);
    await staff.run(() => ([...document.querySelectorAll(".staff-order")].find((entry) => entry.innerText.includes("Rohit")).id = "rohits"));
    await staff.click("Cancel order", "#rohits");
    await rohit.click("Your meal");
    await rohit.see("Order cancelled.");
    for (const phone of [asha, ravi, priya]) await phone.see("1 × Rasgulla");
    await section("Floor overview");
    await staff.click("T5", ".staff-tables");
    await staff.see("4 GUESTS ON THIS BILL");
    await audit(staff, "staff shared table");
    if (has("--shots")) {
      await staff.run(() => document.querySelector(".staff-session-card").scrollIntoView({ block: "center", behavior: "instant" }));
      await staff.screenshot("docs/screens/staff-shared-table-bill-1440.jpg");
    }
  });

  await partyStep("new phone", "the same number on another phone gets the same place back", async () => {
    // One number can ask for a new code after 30 seconds. The page counts that down, and so does this test.
    const asked = count(`SELECT MAX(created_at) FROM phone_codes WHERE phone = '91${PHONES.Ravi}'`);
    await new Promise((done) => setTimeout(done, Math.max(0, asked + 30_500 - Date.now())));
    await introduce(secondPhone, "Ravi");
    await secondPhone.click("Take a seat", "[role=dialog]");
    await secondPhone.see("Welcome to table 5");
    await secondPhone.click("Your meal");
    await secondPhone.see("1 × Paneer Biryani");
    await ravi.see("Your table session has ended");
    assert.equal(count("SELECT COUNT(*) FROM visit_members"), 4);
    phones.Ravi = secondPhone;
  });

  await partyStep("checkout", "no order slips in after the bill is asked for, until staff open it again", async () => {
    await choose(asha, "Rasgulla");
    await priya.click("Request cash payment", "main", 2);
    await priya.see("Waiting for cash collection");
    await asha.click("Send order to staff", "[role=dialog]");
    await asha.until("document.querySelector('[role=dialog] [role=alert]')", "a refusal while the bill is open");
    assert.equal(count("SELECT COUNT(*) FROM orders"), 4);
    await staff.click("Let guests order again", "main");
    await staff.see("Table 5 can order again.");
    await send(asha);
    assert.equal(count("SELECT COUNT(*) FROM orders"), 5);
  });

  await partyStep("payment", "one payment, one receipt without names", async () => {
    await section("Incoming orders");
    for (const [from, label, left] of [["Incoming orders", "Send to kitchen", 4], ["Kitchen", "Mark all stations ready", 4], ["Kitchen", "Mark served", 4]]) {
      await section(from);
      for (let more = left; more > 0; more--) {
        await staff.click(label, "main");
        await staff.until(`[...document.querySelectorAll('main button')].filter(b => __t.clean(b.textContent) === ${JSON.stringify(label)}).length === ${more - 1}`, label);
      }
    }
    await asha.click("Your bill");
    await asha.fill("A little thank you", "50");
    await asha.click("Request cash payment");
    await priya.click("Your meal");
    await priya.see("Tip ₹50.00", ".dine-party");
    const parts = await priya.run(() => [...document.querySelectorAll(".dine-party .dine-bill-row strong")].map((entry) => Math.round(Number(entry.textContent.replace(/[^0-9.]/g, "")) * 100)));
    assert.equal(parts.at(-1), parts.slice(0, -1).reduce((sum, part) => sum + part, 0), `the card does not add up: ${parts}`);
    await section("Payments");
    await staff.click("Confirm", "main");
    for (const phone of Object.values(phones)) {
      await phone.click("Your bill");
      await phone.see("Thank you for sharing your table.");
    }
    const receipt = await priya.run(async () => {
      const { token } = JSON.parse(localStorage["orchid.guest.v1"]);
      return (await fetch("/api/restaurant?action=receipt", { headers: { Authorization: `Bearer ${token}` } })).text();
    });
    const printed = await asha.printView(`${results}/print-shared-bill.jpg`);
    for (const paper of [receipt, printed]) for (const [name, number] of Object.entries(PHONES)) assert.ok(!paper.includes(name) && !paper.includes(number.slice(-4)), `${name} is on the bill`);
    assert.ok(receipt.includes("2 x Paneer Biryani") && receipt.includes("2 x Rasgulla"), receipt);
    assert.equal(count("SELECT COUNT(*) FROM receipts"), 1);
    assert.equal(count("SELECT SUM(amount_paise) FROM settlements"), count("SELECT SUM(total_paise) FROM orders WHERE status <> 'cancelled'") + 5000);
  });

  await partyStep("next guests", "a closed table starts clean, and history says who did what", async () => {
    await staff.click("Close guest session", "main");
    for (const phone of Object.values(phones)) await phone.see("Your table session has ended");
    // Rohit's number is still confirmed on this phone, so one tap is enough. The old meal stays with the old visit.
    await rohit.goto(card(5));
    await rohit.see("Mobile number ending 4404 is confirmed", "[role=dialog]");
    await rohit.click("Take a seat", "[role=dialog]");
    await rohit.see("Welcome to table 5");
    await rohit.click("Your meal");
    await rohit.see("Table 5 · 1 guest");
    assert.ok(!/Biryani|Rasgulla|Asha|Priya/.test(await rohit.text("main")), "the earlier meal is visible");
    await staff.click("Sign out");
    await staff.fill("Staff access key", staffKey);
    await staff.click("Sign in securely");
    await section("Team");
    for (const line of ["let Rohit join the table", "cancelled an order", "opened a bill again for new orders", "closed the guest session"]) await staff.see(line);
    assert.ok(/Kiran/.test(await staff.text(".staff-history")), "the history has no name");
  });

  const desk = (table) => card(table).replace("#", "&desk=1#");
  await partyStep("one tablet", "staff seat guests without a number at two tables from the same tablet", async () => {
    const seat = async (table, name, dish) => {
      await staff.goto(desk(table));
      await staff.see("Other guests never see it", "[role=dialog]");
      assert.equal(await staff.run(() => window.__t.field("Your name", "[role=dialog]").value), "", "the last guest's name is still there");
      await staff.fill("Your name", name, "[role=dialog]");
      await staff.click("Staff: seat this guest", "[role=dialog]");
      await staff.see(`Welcome to table ${table}`);
      await staff.see("A little something delicious?", ".dine-cart");
      await staff.fill("Search dishes", dish.toLowerCase());
      await staff.click(`Customize and add ${dish}`);
      await staff.click("Add to your order", "[role=dialog]");
      await staff.click("Send order to staff", ".dine-cart");
      await staff.see("The team has your order.");
    };
    await seat(3, "Grandfather", "Paneer Biryani");
    await seat(4, "Grandmother", "Rasgulla");
    await staff.goto(desk(3));
    await staff.click("Your meal");
    await staff.see("1 × Paneer Biryani");
    assert.equal(await staff.run(() => Boolean(document.querySelector("[role=dialog]"))), false);
    assert.equal(count("SELECT COUNT(DISTINCT v.table_number) FROM visits v JOIN orders o ON o.visit_id = v.id WHERE v.status = 'open' AND v.table_number IN (3, 4)"), 2);
  });

  await partyStep("kitchen key", "the kitchen sees what to cook, and nothing about guests or money", async () => {
    await staff.goto(`${site}/staff`);
    await section("Team");
    await staff.fill("Name", "Cook", "main");
    await staff.fill("Their key opens", "kitchen", "main");
    await staff.click("Add", "main");
    kitchenKey = await staff.until(() => /[A-Z0-9]{4}(-[A-Z0-9]{4}){3}/.exec(document.querySelector(".staff-team-key")?.innerText)?.[0], "the kitchen key");
    await staff.see("KITCHEN SCREEN ONLY");
    await audit(staff, "staff team with a kitchen key");
    await section("Incoming orders");
    await staff.click("Send to kitchen", "main");
    await staff.see("updated.");
    const kitchen = await browser.page("kitchen", 1024, 768);
    pages.push(kitchen);
    await kitchen.goto(`${site}/staff`);
    await kitchen.fill("Staff access key", kitchenKey);
    await kitchen.click("Sign in securely");
    await kitchen.see("Staff workspace · Cook");
    await kitchen.see("1×");
    const seen = await kitchen.text(".staff-shell");
    assert.ok(/Biryani|Rasgulla/.test(seen), "no dish to cook");
    assert.ok(!/₹|Grandfather|Grandmother|Total|Settled revenue|Active tables/.test(seen), `the kitchen sees too much: ${seen}`);
    assert.deepEqual(await kitchen.run(() => [...document.querySelectorAll(".staff-sidebar nav button")].map((button) => button.innerText.trim())), ["Kitchen"]);
    await audit(kitchen, "staff kitchen only");
    await kitchen.click("Mark all stations ready", "main");
    await kitchen.see("updated.");
    assert.equal(count("SELECT COUNT(*) FROM orders o JOIN visits v ON v.id = o.visit_id WHERE v.table_number IN (3, 4) AND o.status = 'ready'"), 1);
    assert.equal(await kitchen.run(() => Boolean(window.__t.button("Mark served", "main"))), false);
    await section("Kitchen");
    await staff.see("Mark served", "main");
  });

  await partyStep("guests left", "an unpaid bill does not keep the next guests from the table", async () => {
    // A quick guest on a slow connection taps before the page knows that a table asks for a number. The number that
    // was confirmed earlier must survive that.
    await ravi.send("Network.setBlockedURLs", { urls: ["*action=menu*"] });
    await ravi.goto(card(3));
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.see("Mobile number ending 2202 is confirmed", "[role=dialog]");
    await ravi.send("Network.setBlockedURLs", { urls: [] });
    ravi.problems = ravi.problems.filter((problem) => !/status of 403|ERR_BLOCKED_BY_CLIENT/.test(problem));
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.see("already has guests", "[role=dialog]");
    await staff.goto(`${site}/staff`);
    await staff.click("T3", ".staff-tables");
    await staff.click("Guests left without paying", "main");
    await staff.see("Table 3 is free.");
    await staff.see("This table is available");
    await ravi.see("Your request to join has ended", "[role=dialog]");
    await ravi.click("Take a seat", "[role=dialog]");
    await ravi.see("Welcome to table 3");
    await ravi.click("Your meal");
    await ravi.see("Table 3 · 1 guest");
    assert.ok(!/Biryani|Grandfather/.test(await ravi.text("main")), "the unpaid meal is visible to the next guest");
    await section("Payments");
    await staff.see("These guests left without paying.");
    await audit(staff, "staff shared table left");
  });

  await step("12.3", "no secrets or guest details in assets and logs", async () => {
    const assets = new Set(pages.flatMap((page) => page.requests.filter((request) => /\/assets\/|\.js|\.css/.test(request.url)).map((request) => request.url)));
    const text = (await Promise.all([...assets].map((url) => fetch(url).then((reply) => reply.text())))).join("\n");
    assert.ok(assets.size > 5, "no assets were checked");
    for (const secret of [staffKey, "STAFF_ACCESS_KEY", "RAZORPAY_KEY_SECRET", "RESEND_API_KEY", "TURNSTILE_SECRET_KEY"]) assert.ok(!text.includes(secret), `${secret.slice(0, 8)}… is in a browser file`);
    for (const secret of [staffKey, personalKey, kitchenKey, ...Object.values(PHONES), "Birthday surprise", "9000000001", "Ravi Test", "Less oil", invite, reference].filter(Boolean)) assert.ok(!log.join("").includes(secret), "a private value is in the server log");
  });

  // A refused sign-in, the wrong-table invite, the offline moment, ended visits and the signed-out read are expected.
  const unexpected = pages.flatMap((page) => page.problems.map((problem) => `${page.name}: ${problem}`)).filter((problem) => !/status of (400|401|404|409)|ERR_INTERNET_DISCONNECTED/.test(problem));
  report.unexpected = unexpected;
  assert.deepEqual(unexpected, [], "browser errors");
  report.result = "passed";
} catch (error) {
  report.result = "failed";
  report.error = error.stack;
  report.problems = pages.flatMap((page) => page.problems.map((problem) => `${page.name}: ${problem}`));
  report.serverLog = log.join("").slice(-6000);
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  writeFileSync(`${results}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
  stopServer();
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    // Windows can hold a file a little longer. The next run empties the folder first.
  }
  console.log(`${report.result}. Report: ${results}/report.json`);
}
