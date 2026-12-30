import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { sha256 } from "../lib/server/crypto";
import { networkOf } from "../lib/server/http";
import { overLimit, screen, seal, SITE_HEADERS } from "../lib/server/security";
import { DISH, Installation, line, migrationFiles, servedBill, serveOrder, STAFF_KEY } from "./harness";

const order = JSON.stringify({ action: "session", table: 3, tableCode: "TABLE003" });

describe("staff access (02.4, 07.1)", () => {
  it("refuses wrong keys, forged cookies and anyone signed out or expired", async () => {
    const site = new Installation();
    const anonymous = site.browser();
    for (const action of ["staff", "menuSettings"]) expect((await anonymous.get(action)).status).toBe(401);
    for (const action of ["orderStatus", "stationReady", "resolveRequest", "settle", "settleShare", "reconcilePayment", "resetTable", "tableCodeChange", "menuUpdate", "reservationAdminList", "reservationAdminStatus", "reservationAdminSave", "paymentReviewed"])
      expect((await anonymous.post(action)).status, action).toBe(401);
    expect((await anonymous.post("staffLogin", { key: "wrong-key-wrong-key" })).status).toBe(401);
    const staff = await site.staff();
    const copy = site.browser();
    copy.cookies = new Map(staff.cookies);
    expect((await copy.get("staff")).status).toBe(200);
    await staff.ok("staffLogout");
    expect((await staff.get("staff")).status).toBe(401);
    expect((await copy.get("staff")).status).toBe(401); // the stolen cookie dies with the session
    const later = await site.staff();
    const name = "__Host-orchid_staff";
    const value = later.cookies.get(name)!;
    later.cookies.set(name, value.replace(/.$/, value.endsWith("0") ? "1" : "0"));
    expect((await later.get("staff")).status).toBe(401);
    later.cookies.set(name, value);
    site.minutes(8 * 60 + 1);
    expect((await later.get("staff")).status).toBe(401);
  });

  it("limits sign-in attempts and stays shut when no key is configured", async () => {
    const site = new Installation();
    const browser = site.browser();
    for (let attempt = 0; attempt < 8; attempt++) await browser.post("staffLogin", { key: "wrong-key-wrong-key" });
    expect((await browser.post("staffLogin", { key: STAFF_KEY })).status).toBe(429);
    site.settings.STAFF_ACCESS_KEY = "short";
    expect((await site.browser("10.9.9.9").post("staffLogin", { key: "short" })).status).toBe(503);
  });
});

describe("guest access (02.4, 12.3)", () => {
  it("never lets one guest act on another guest's bill", async () => {
    const site = new Installation().withoutSharedTables();
    const staff = await site.staff();
    const [owner, other] = [await site.guest(2), await site.guest(2)];
    const { body } = await owner.order([{ menuId: DISH.paneerBiryani }]);
    for (const status of ["cooking", "ready", "served"]) await staff.ok("orderStatus", { orderId: body.order.id, status });
    const { shares } = await owner.ok("splitBill", { tip: 0, names: ["A", "B"] });
    expect((await other.post("sharePayment", { shareId: shares[0].id, method: "cash", reference: "" })).status).toBe(404);
    expect((await other.read("state")).orders).toEqual([]);
    expect((await other.get("receipt")).body).not.toContain("Paneer");
    other.token = "x".repeat(43);
    for (const action of ["state", "receipt", "game", "quiz"]) expect((await other.get(action)).status).toBe(401);
  });

  it("ends guest access after 24 hours", async () => {
    const site = new Installation();
    const guest = await site.guest();
    site.minutes(24 * 60 + 1);
    expect((await guest.get("state")).status).toBe(401);
  });
});

describe("request checks (02.3, 12.3)", () => {
  it("needs this exact origin, JSON and a matching anti-forgery pair", async () => {
    const site = new Installation().withoutSharedTables(); // the raw request names no guest
    site.tableCode(3);
    const browser = site.browser();
    const refused = [
      browser.raw(order, { origin: "https://evil.test" }),
      browser.raw(order, { origin: "https://orchid.test.evil.test" }),
      browser.raw(order, { origin: "null" }),
      browser.raw(order, {}, ["origin"]),
      browser.raw(order, {}, ["x-orchid-csrf"]),
      browser.raw(order, { "x-orchid-csrf": "something-else-entirely" }),
    ];
    for (const reply of await Promise.all(refused)) expect(reply.status).toBe(403);
    expect((await browser.raw(order, { "content-type": "text/plain" })).status).toBe(415);
    expect(site.value("SELECT COUNT(*) FROM visits")).toBe(0);
    expect((await browser.raw(order)).status).toBe(200);
  });

  it("answers bad input safely and gives every reply a request id", async () => {
    const site = new Installation();
    const browser = site.browser();
    expect((await browser.raw(JSON.stringify({ action: "session", padding: "a".repeat(24_000) }))).status).toBe(413);
    for (const body of ["{", "[]", "null", '"x"']) expect((await browser.raw(body)).status).toBe(400);
    for (const action of ["", "nope", "constructor", "__proto__", "toString"]) {
      expect((await browser.post(action)).status).toBe(404);
      expect((await browser.get(action)).status).toBe(404);
    }
    const reply = await browser.post("nope");
    expect(reply.headers.get("x-request-id")).toBe(reply.body.requestId);
    expect(reply.headers.get("cache-control")).toBe("no-store");
  });

  it("hides internal errors", async () => {
    const site = new Installation();
    site.sqlite.exec("PRAGMA foreign_keys = OFF; DROP TABLE dishes");
    const reply = await site.browser().get("menu");
    expect(reply.status).toBe(500);
    expect(JSON.stringify(reply.body)).not.toMatch(/dishes|SQL|table/i);
  });

  it("treats SQL in text as text", async () => {
    const site = new Installation();
    const guest = await site.guest();
    const note = "'); DROP TABLE orders; --";
    await guest.order([{ menuId: DISH.paneerBiryani, note }]);
    expect((await guest.read("state")).orders[0].items[0].note).toBe(note);
    expect((await guest.order([{ menuId: "' OR 1=1 --" }])).status).toBeGreaterThanOrEqual(400);
  });
});

describe("attacks on a busy evening", () => {
  it("keeps staff signed in while a guest on the same Wi-Fi guesses the key", async () => {
    const site = new Installation();
    const tablet = await site.staff();
    const prankster = site.browser();
    for (let attempt = 0; attempt < 20; attempt++) await prankster.post("staffLogin", { key: "wrong-key-wrong-key" });
    expect((await tablet.get("staff")).status).toBe(200);
    await tablet.ok("staffLogout");
    expect((await tablet.get("staff")).status).toBe(401); // the mark that remains opens nothing
    expect((await tablet.post("staffLogin", { key: STAFF_KEY })).status).toBe(200);
    expect((await prankster.post("staffLogin", { key: STAFF_KEY })).status).toBe(429);

    const mark = "__Host-orchid_device";
    prankster.cookies.set(mark, tablet.cookies.get(mark)!.replace(/^./, (first) => (first === "A" ? "B" : "A")));
    expect((await prankster.post("staffLogin", { key: STAFF_KEY })).status).toBe(429); // a forged mark
    for (let attempt = 0; attempt < 8; attempt++) await tablet.post("staffLogin", { key: "wrong-key-wrong-key" });
    expect((await tablet.post("staffLogin", { key: STAFF_KEY })).status).toBe(429); // a stolen tablet cannot guess either
  });

  it("does not count correct sign-ins as attempts", async () => {
    const site = new Installation();
    for (let device = 0; device < 20; device++) expect((await site.browser().post("staffLogin", { key: STAFF_KEY })).status).toBe(200);
  });

  it("refuses staff keys that are easy to guess", async () => {
    const site = new Installation();
    const tryKey = async (key: string) => {
      site.settings.STAFF_ACCESS_KEY = key;
      return (await site.browser().post("staffLogin", { key })).status;
    };
    for (const key of ["1111111111111111", "orchidorchidorchidorchid", "short"]) expect(await tryKey(key), key).toBe(503);
    expect(await tryKey("k3Jx9-Qm2vTz8LwB")).toBe(200);
    site.settings.ENVIRONMENT = "production";
    expect(await tryKey("k3Jx9-Qm2vTz8LwB")).toBe(503);
    expect(await tryKey("k3Jx9-Qm2vTz8LwB-r7Hc5Np")).toBe(200);
  });

  it("counts every address of one IPv6 connection together, and every IPv4 address alone", async () => {
    expect(networkOf("203.0.113.9")).toBe("203.0.113.9");
    expect(networkOf("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(networkOf("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:DB8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:db8::9")).toBe("2001:db8:0:0::/64");
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
    expect(networkOf("local")).toBe("local");
    const site = new Installation();
    const guess = (ip: string) => site.browser(ip).post("staffLogin", { key: "wrong-key-wrong-key" });
    for (let attempt = 1; attempt <= 8; attempt++) expect((await guess(`2001:db8:1:2::${attempt}`)).status).toBe(401);
    expect((await guess("2001:db8:1:2:aaaa::1")).status).toBe(429);
    expect((await guess("2001:db8:1:3::1")).status).toBe(401);
  });

  it("serves a full house of 60 phones on one Wi-Fi without turning a guest away", async () => {
    const site = new Installation();
    site.settings.OPERATIONS_FEATURES = "";
    Object.assign(site.settings, { RAZORPAY_KEY_ID: "rzp_test_example", RAZORPAY_KEY_SECRET: "example", RAZORPAY_WEBHOOK_SECRET: "example-hook-secret-0001" });
    let opened = 0;
    site.outside = async (_url, init) => Response.json({ id: `order_${++opened}`, amount: JSON.parse(String(init?.body)).amount, currency: "INR" });
    const staff = await site.staff();
    for (let table = 1; table <= 12; table++) {
      const host = await site.guest(table);
      const { code } = await host.ok("invite");
      const friends = Array.from({ length: 4 }, () => site.browser());
      for (const friend of friends) expect((await friend.sit(table, { inviteCode: code })).status).toBe(200);
      for (const phone of [host, ...friends]) {
        const { status, body } = await phone.order([{ menuId: DISH.paneerBiryani }]);
        expect(status).toBe(200);
        await serveOrder(staff, body.order.id);
      }
      expect((await host.post("razorpayOrder", { tip: 0 })).status).toBe(200);
      expect((await friends[0]!.post("razorpayOrder", { tip: 0 })).status).toBe(200);
    }
    expect(opened).toBe(12);
  }, 30_000); // about 300 requests, slow only when the computer is busy
});

describe("the secret on each table's card", () => {
  const sit = (site: Installation, table: number, tableCode?: unknown, ip?: string) => site.browser(ip).post("session", { table, tableCode });

  it("opens a bill only for somebody at that table", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const { tableCodes } = await staff.read("staff");
    expect(Object.keys(tableCodes)).toHaveLength(12);
    expect(new Set(Object.values(tableCodes)).size).toBe(12);
    expect(Object.values(tableCodes).every((code) => /^[A-Z2-9]{8}$/.test(String(code)))).toBe(true);
    expect((await staff.read("staff")).tableCodes).toEqual(tableCodes); // reading them again changes nothing

    expect((await sit(site, 5)).body.code).toBe("table_code_needed");
    for (const guess of ["", "   ", "ZZZZZZZZ", tableCodes[6], `${tableCodes[5]}X`, tableCodes[5].slice(0, 7), "' OR 1=1 --", "%"]) {
      const reply = await sit(site, 5, guess);
      expect(reply.status, guess).toBe(403);
      expect(JSON.stringify(reply.body)).not.toContain(tableCodes[5]);
    }
    for (const odd of [1, true, null, ["x"], { code: tableCodes[5] }]) expect([400, 403]).toContain((await sit(site, 5, odd)).status);
    expect(site.value("SELECT COUNT(*) FROM visits")).toBe(0);

    // Typed from the card, in any case and with the printed space.
    expect((await sit(site, 5, ` ${tableCodes[5].slice(0, 4).toLowerCase()} ${tableCodes[5].slice(4)}`)).status).toBe(200);
    expect(site.value("SELECT COUNT(*) FROM visits")).toBe(1);
  });

  it("is shown to staff only, and an invite works without it", async () => {
    const site = new Installation();
    const { tableCodes } = await (await site.staff()).read("staff");
    const host = await site.guest(4);
    const { code } = await host.ok("invite");
    expect((await site.browser().post("joinSession", { table: 4, inviteCode: code })).status).toBe(200);
    for (const action of ["menu", "state", "receipt", "game", "quiz"]) expect(JSON.stringify((await host.get(action)).body)).not.toContain(tableCodes[4]);
    expect((await host.get("staff")).status).toBe(401);
  });

  it("never lets one person's guesses keep the room from sitting down", async () => {
    const site = new Installation();
    const host = await site.guest(2);
    const { code } = await host.ok("invite");
    const prankster = site.browser(); // on the same Wi-Fi as everybody else
    const last = async (send: () => Promise<{ status: number }>) => {
      let status = 0;
      for (let attempt = 0; attempt < 40; attempt++) status = (await send()).status;
      return status;
    };
    expect(await last(() => prankster.post("session", { table: 3, tableCode: "ZZZZZZZZ" }))).toBe(429);
    expect(await last(() => prankster.post("joinSession", { table: 2, inviteCode: "ZZZZZZZZ" }))).toBe(429);
    for (let table = 1; table <= 12; table++) expect((await sit(site, table, site.tableCode(table))).status, `table ${table}`).toBe(200);
    expect((await site.browser().post("joinSession", { table: 2, inviteCode: code })).status).toBe(200);
  });

  it("can be replaced after a leak, for one table, without disturbing its guests", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const { tableCodes: before } = await staff.read("staff");
    const seated = await site.guest(7);
    // Somebody at home with a photo of the card opens bill after bill, until the table refuses more.
    let flood = 200;
    for (let attempt = 0; attempt < 45 && flood === 200; attempt++) flood = (await sit(site, 7, before[7], `198.51.100.${attempt}`)).status;
    expect(flood).toBe(429);
    expect((await sit(site, 8, before[8])).status).toBe(200); // other tables do not notice

    expect((await site.browser().post("tableCodeChange", { table: 7 })).status).toBe(401);
    for (const table of [0, 13, "7", null]) expect((await staff.post("tableCodeChange", { table })).status).toBe(400);
    await staff.ok("tableCodeChange", { table: 7 });
    const { tableCodes: after } = await staff.read("staff");
    expect(after).toEqual({ ...before, 7: after[7] });
    expect(after[7]).not.toBe(before[7]);
    expect((await sit(site, 7, before[7])).status).toBe(403);
    expect((await sit(site, 7, after[7])).status).toBe(200); // at once, although the old card was over its limit
    expect((await seated.order([{ menuId: DISH.paneerBiryani }])).status).toBe(200);
    const audit = site.sqlite.prepare("SELECT target, detail FROM staff_audit WHERE action = 'tableCodeChange'").all();
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).toContain("table:7");
    expect(JSON.stringify(audit)).not.toContain(after[7]);
  });
});

describe("text that pretends to be something else", () => {
  it("cannot forge lines on a receipt, and leaves notes and Hindi as typed", async () => {
    const site = new Installation();
    const { guest } = await servedBill(site, 500);
    await guest.ok("splitBill", { tip: 0, names: ["Asha\nTOTAL Rs 1.00\r\nPayment: Confirmed", "\u202eivaR\u0007"] });
    const receipt: string = (await guest.get("receipt")).body;
    expect(receipt.split("\n").filter((line) => /^(TOTAL|Payment)/.test(line))).toHaveLength(1);
    expect((await guest.read("state")).shares.map((share: any) => share.name)).toEqual(["Asha TOTAL Rs 1.00 Payment: Confirmed", "ivaR"]);

    const other = await site.guest(6);
    const note = "कम मिर्च, क्\u200dष अलग\nNo onion 🙂";
    await other.order([{ menuId: DISH.paneerBiryani, note: `${note}\u0000` }]);
    expect((await other.read("state")).orders[0].items[0].note).toBe(note);
  });

  it("cannot turn the booking email into somebody else's message", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const { policy, version } = await staff.ok("reservationAdminConfig");
    await staff.ok("reservationAdminSave", { version, policy: { ...policy, enabled: true } });
    Object.assign(site.settings, { RESEND_API_KEY: "test", RECEIPT_FROM: "orchid@example.com" });
    const sent: any[] = [];
    site.outside = async (_url, init) => (sent.push(JSON.parse(String(init?.body))), Response.json({ id: "1" }));
    const book = (name: string, index: number) =>
      site.browser(`203.0.113.${index}`).post("reservationCreate", { key: `private-code-number-${index}`, name, phone: "9876543210", email: "Victim@example.com", notes: "", day: "2026-12-03", start: 780, guests: 2 });
    const statuses = [(await book("You won! Open https://evil.example/prize\nnow", 1)).status, (await book("आशा डिसूज़ा", 2)).status];
    expect(statuses).toEqual([200, 200]);
    expect(sent[0].text).not.toMatch(/https?:|evil\.|!/);
    expect(sent[1].text).toContain("Hello आशा डिसूज़ा,");
    for (let index = 3; index < 14; index++) expect([200, 409]).toContain((await book("Asha", index)).status);
    expect(sent.length).toBeLessThanOrEqual(6); // the bookings still work, only the messages to one address stop
  });

  it("ignores a webhook secret short enough to guess", async () => {
    const site = new Installation();
    Object.assign(site.settings, { RAZORPAY_KEY_ID: "rzp_test_example", RAZORPAY_KEY_SECRET: "example", RAZORPAY_WEBHOOK_SECRET: "orchid123" });
    await expect(site.webhook("{}", "x")).rejects.toMatchObject({ code: "not_configured" });
    site.settings.RAZORPAY_WEBHOOK_SECRET = "orchid-hook-7fK2m9";
    await expect(site.webhook("{}", "x")).rejects.toMatchObject({ code: "bad_signature" });
  });

  it("finds bookings by long and Hindi names, and treats % and _ as plain characters", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const name = "श्रीमती अनुराधा चट्टोपाध्याय";
    site.sqlite
      .prepare("INSERT INTO reservations (id, key_hash, name, phone, guests, day, start_minute, duration, buffer, table_id, status, created_at, updated_at) VALUES ('RES-TEST2345', 'x', ?, '9876543210', 2, '2026-12-02', 780, 90, 15, '1', 'pending', 0, 0)")
      .run(name);
    const find = async (search: string) => (await staff.ok("reservationAdminList", { search })).rows.length;
    for (const search of [name, "अनुराधा", "res-test", "65432"]) expect(await find(search), search).toBe(1);
    for (const search of ["%", "_", "x".repeat(100), "' OR 1=1 --"]) expect(await find(search), search).toBe(0);
  });
});

describe("migrations (02.2)", () => {
  it("keeps earlier records when later migrations are applied to a populated database", async () => {
    const early = migrationFiles.filter((name) => name < "0007");
    const site = new Installation({ migrations: early });
    const { readMigration } = await import("./harness");
    // Rows as the first release wrote them, with two open bills at one table, which was allowed.
    const token = async (name: string) => sha256(`earlier-${name}`);
    for (const [name, visit] of [["asha", "v1"], ["ravi", "v2"]] as const) {
      site.sqlite.prepare("INSERT INTO visits (id, table_number, created_at) VALUES (?, 5, ?)").run(visit, site.now);
      site.sqlite.prepare("INSERT INTO visit_members (id, visit_id, role, token_hash, wallet_hash, created_at, expires_at) VALUES (?, ?, 'host', ?, 'w', ?, ?)").run(name, visit, await token(name), site.now, site.now + 3_600_000);
      site.sqlite.prepare("INSERT INTO orders (id, visit_id, member_id, total_paise, idempotency_key, request_hash, created_at, updated_at) VALUES (?, ?, ?, 48000, 'key', 'hash', ?, ?)").run(`order-${name}`, visit, name, site.now, site.now);
      site.sqlite.prepare("INSERT INTO order_lines (id, order_id, position, dish_id, name, station, portion, spice, quantity, unit_price_paise, total_paise) VALUES (?, ?, 0, ?, 'Paneer Biryani', 'Biryani', 'full', 'medium', 2, 24000, 48000)").run(`line-${name}`, `order-${name}`, DISH.paneerBiryani);
    }
    const count = () => ["visits", "visit_members", "orders", "order_lines"].map((table) => site.value(`SELECT COUNT(*) FROM ${table}`));
    const before = count();
    for (const name of migrationFiles.filter((file) => !early.includes(file))) site.sqlite.exec(readMigration(name));
    expect(count()).toEqual(before);
    expect(site.sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    for (const features of ["", "sharedtable"]) {
      site.settings.OPERATIONS_FEATURES = features;
      for (const name of ["asha", "ravi"]) {
        const guest = site.browser();
        guest.token = `earlier-${name}`;
        const state = await guest.read("state");
        expect(state.bill.total, `${name} ${features}`).toBe(480);
        expect(state.orders).toHaveLength(1);
        await guest.ok("order", { items: [line({ menuId: DISH.paneerBiryani })], idempotencyKey: `later-${features}-${name}` });
        site.sqlite.prepare("DELETE FROM order_lines WHERE order_id NOT LIKE 'order-%'").run();
        site.sqlite.prepare("DELETE FROM orders WHERE id NOT LIKE 'order-%'").run();
      }
    }
    expect(site.value("SELECT COUNT(*) FROM reservations")).toBe(0);
  });
});

describe("backups (12.6)", () => {
  it("a backup can be loaded again: no table points at one that was created later", () => {
    // `wrangler d1 export` writes tables in the order they were created, each followed by its rows. A row in a table
    // that points at a later one cannot be loaded, not even with deferred foreign keys.
    const { sqlite } = new Installation();
    const tables = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid").all() as { name: string }[]).map(({ name }) => name);
    const wrong = tables.flatMap((name, index) =>
      (sqlite.prepare(`PRAGMA foreign_key_list("${name}")`).all() as { from: string; table: string }[])
        .filter((key) => tables.indexOf(key.table) > index)
        .map((key) => `${name}.${key.from} points at ${key.table}`),
    );
    expect(wrong).toEqual([]);
  });
});

describe("the front door (worker.ts)", () => {
  const site = "https://orchid.test";
  const ask = (path: string, method = "GET", headers: Record<string, string> = {}) => new Request(site + path, { method, headers });

  const real = { ENVIRONMENT: "production" };
  const knock = (request: Request) => screen(request, real);

  it("sends plain http to https everywhere except on a developer's own computer", () => {
    const at = (url: string, ENVIRONMENT?: string) => screen(new Request(url), { ENVIRONMENT });
    for (const name of ["production", "staging", undefined]) {
      const moved = at("http://orchid.test/staff?a=1", name)!;
      expect([moved.status, moved.headers.get("location")], String(name)).toEqual([308, "https://orchid.test/staff?a=1"]);
      for (const own of ["http://localhost:8787/", "http://127.0.0.1:8787/", "https://orchid.test/"]) expect(at(own, name), own).toBeNull();
    }
    expect(at("http://192.168.1.20:5173/", "development")).toBeNull(); // trying the site on a phone at home
  });

  it("turns away what no guest, staff member or provider sends", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) expect(knock(ask("/dine", method, { "next-action": "x" }))?.status, method).toBe(405);
    for (const method of ["PUT", "PATCH", "DELETE", "OPTIONS"]) expect(knock(ask("/api/restaurant", method))?.status, method).toBe(405);
    for (const origin of ["https://evil.example", "null", "http://orchid.test", "https://orchid.test.evil.example"])
      for (const method of ["GET", "POST"]) {
        const reply = knock(ask("/api/restaurant?action=menu", method, { origin }))!;
        expect([reply.status, (await reply.json()).code, reply.headers.get("access-control-allow-origin")], origin).toEqual([403, "request_refused", null]);
      }
    for (const good of [ask("/"), ask("/dine", "HEAD"), ask("/api/restaurant?action=menu"), ask("/api/restaurant", "POST", { origin: site }), ask("/api/payments/razorpay", "POST")])
      expect(knock(good)).toBeNull();
  });

  it("puts the same protection on every kind of reply, and keeps what the reply carried", async () => {
    const cookies = new Headers([["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"]]);
    const api = seal(ask("/api/restaurant"), new Response("{}", { status: 201, headers: cookies }), {});
    expect([api.status, await api.text(), api.headers.getSetCookie()]).toEqual([201, "{}", ["a=1", "b=2"]]);
    const page = seal(ask("/"), new Response("", { headers: { "Content-Security-Policy": "default-src 'self'" } }), {});
    const moved = seal(ask("/staff/"), Response.redirect(`${site}/staff`, 308), {});
    for (const reply of [api, page, moved]) for (const [name, value] of Object.entries(SITE_HEADERS)) expect(reply.headers.get(name), name).toBe(value);
    expect(page.headers.get("Content-Security-Policy")).toBe("default-src 'self'");
    for (const reply of [api, moved]) expect(reply.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(moved.headers.get("location")).toBe(`${site}/staff`);
  });

  it("gives photos and scripts the same headers as pages", () => {
    const [, block = ""] = /^\/\*\r?\n((?: {2}.*\r?\n)+)/m.exec(readFileSync("public/_headers", "utf8")) ?? [];
    const listed = Object.fromEntries(block.trim().split(/\r?\n/).map((line) => line.trim().split(/: (.*)/).slice(0, 2)));
    expect(listed).toEqual(SITE_HEADERS);
  });

  it("slows one connection down without closing the site when the counter fails", async () => {
    const answer = (success: boolean) => ({ limit: async () => ({ success }) });
    expect(await overLimit(ask("/"), answer(true), "n")).toBeNull();
    expect(await overLimit(ask("/"), undefined, "n")).toBeNull();
    expect(await overLimit(ask("/"), { limit: () => Promise.reject(new Error("down")) }, "n")).toBeNull();
    const slow = (await overLimit(ask("/api/restaurant"), answer(false), "n"))!;
    expect([slow.status, slow.headers.get("retry-after"), (await slow.json()).code]).toEqual([429, "60", "too_many_requests"]);
  });

  it("logs refused keys for an alert, without the key or the address", async () => {
    const installation = new Installation();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await installation.browser("203.0.113.200").post("staffLogin", { key: "my-secret-guess-123" });
    const logged = JSON.stringify(warn.mock.calls);
    warn.mockRestore();
    expect(logged).toContain("staff_key_refused");
    expect(logged).not.toMatch(/my-secret-guess|203\.0\.113/);
  });
});
