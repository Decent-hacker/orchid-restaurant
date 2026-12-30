import { describe, expect, it } from "vitest";
import { staffActions } from "../lib/server/router";
import { atEveryStep, DISH, Installation, migrationFiles, readMigration, servedBill, STAFF_KEY } from "./harness";

const add = async (site: Installation, name: string, role?: "full" | "kitchen") => {
  const owner = await site.staff();
  return { owner, ...(await owner.ok<{ id: string; key: string }>("teamAdd", { name, role })) };
};
const signIn = async (site: Installation, key: string, ip?: string) => {
  const browser = site.browser(ip);
  return { browser, reply: await browser.post("staffLogin", { key }) };
};

describe("a sign-in for each person on the team", () => {
  it("gives a key once, keeps only its hash, and signs that person in", async () => {
    const site = new Installation();
    const { id, key } = await add(site, "Asha");
    expect(key).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/);
    expect(JSON.stringify(site.sqlite.prepare("SELECT * FROM staff_members").all())).not.toContain(key.replaceAll("-", ""));
    const { browser, reply } = await signIn(site, ` ${key.toLowerCase().replaceAll("-", " ")} `);
    expect(reply.status).toBe(200);
    expect((await browser.read("staff")).me).toEqual({ name: "Asha", role: "full" });
    expect((await (await site.staff()).read("staff")).me).toEqual({ name: null, role: "owner" });
    expect(site.value<string>("SELECT member_id FROM staff_sessions WHERE member_id IS NOT NULL")).toBe(id);
  });

  it("lets everyone do the restaurant's work, and only the main key manage the team", async () => {
    const site = new Installation();
    const { id, key } = await add(site, "Asha");
    const { browser: asha } = await signIn(site, key);
    const guest = await site.guest(5);
    await guest.ok("request", { kind: "water" });
    const { requests } = await asha.read("staff");
    await asha.ok("resolveRequest", { requestId: requests[0].id });
    for (const [action, body] of [["teamAdd", { name: "Ravi" }], ["teamKey", { id }], ["teamRemove", { id }]] as const) {
      const refused = await asha.post(action, body);
      expect([refused.status, refused.body.code], action).toEqual([403, "owner_only"]);
      expect((await guest.post(action, body)).status, action).toBe(401);
    }
    expect((await asha.get("team")).status).toBe(403);
    expect((await guest.get("team")).status).toBe(401);
    expect(site.value("SELECT COUNT(*) FROM staff_members")).toBe(1);
  });

  it("names the person behind each change, also after they have left", async () => {
    const site = new Installation();
    const { owner, id, key } = await add(site, "Asha");
    const { browser: asha } = await signIn(site, key);
    const guest = await site.guest(7);
    const { body } = await guest.order([{ menuId: "swiggy-biryani-ki-bahaar-paneer-biryani" }]);
    for (const status of ["cooking", "ready"]) await asha.ok("orderStatus", { orderId: body.order.id, status });
    site.minutes(1);
    await owner.ok("orderStatus", { orderId: body.order.id, status: "served" });
    await guest.ok("payment", { method: "cash", tip: 0, split: 1 });
    const visit = site.value<string>("SELECT id FROM visits");
    await asha.ok("settle", { sessionId: visit });
    await asha.ok("resetTable", { sessionId: visit });
    await owner.ok("tableCodeChange", { table: 3 });
    site.minutes(1);
    await owner.ok("teamRemove", { id });
    const { history, members } = await owner.read("team");
    const lines = history.map((entry: { who: string | null; what: string; table: number | null }) => `${entry.who ?? "main"}: ${entry.what} @${entry.table}`);
    expect(members).toEqual([]);
    expect(lines[0]).toBe("main: removed Asha from the team @null");
    expect(lines).toContain("Asha: sent an order to the kitchen @7");
    expect(lines).toContain("Asha: marked an order ready @7");
    expect(lines).toContain("main: marked an order served @7");
    expect(lines.some((line: string) => /^Asha: confirmed ₹[\d,.]+ received in cash @7$/.test(line))).toBe(true);
    expect(lines).toContain("Asha: closed the guest session @7");
    expect(lines).toContain("main: replaced the table’s QR code @3");
    expect(lines).toContain("main: added Asha to the team @null");
  });

  it("ends a person's access at once when their key is replaced or they are removed", async () => {
    const site = new Installation();
    const { owner, id, key } = await add(site, "Asha");
    const [tablet, phone] = [await signIn(site, key), await signIn(site, key)];
    const { key: next } = await owner.ok<{ key: string }>("teamKey", { id });
    for (const { browser } of [tablet, phone]) expect((await browser.get("staff")).status).toBe(401);
    expect((await signIn(site, key)).reply.status).toBe(401);
    const again = await signIn(site, next);
    expect(again.reply.status).toBe(200);
    await owner.ok("teamRemove", { id });
    expect((await again.browser.get("staff")).status).toBe(401);
    expect((await again.browser.post("tableCodeChange", { table: 1 })).status).toBe(401);
    expect((await signIn(site, next)).reply.status).toBe(401);
    expect((await owner.post("teamRemove", { id })).status).toBe(404);
    expect((await owner.post("teamKey", { id })).status).toBe(404);
    expect((await owner.get("staff")).status).toBe(200); // the main key is not disturbed
  });

  it("opens nothing with an old key, however closely the sign-in and its replacement meet", async () => {
    for (const action of ["teamKey", "teamRemove"]) {
      const steps = await atEveryStep(async (meet, step) => {
        const site = new Installation();
        const { owner, id, key } = await add(site, "Asha");
        let met = false; // not in the last round, where the sign-in is over before its turn comes
        site.db.between = meet(() => ((met = true), owner.ok(action, { id })));
        const { browser } = await signIn(site, key);
        site.db.between = null;
        expect((await browser.get("staff")).status, `${action} before step ${step}`).toBe(met ? 401 : 200);
      });
      expect(steps).toBeGreaterThan(3);
    }
  });

  it("keeps two people apart and still counts wrong keys", async () => {
    const site = new Installation();
    const { owner } = await add(site, "Asha");
    const twin = await owner.post("teamAdd", { name: "asha" });
    expect([twin.status, twin.body.code]).toEqual([409, "name_taken"]);
    for (const name of ["", "   ", "x".repeat(41), 5]) expect((await owner.post("teamAdd", { name })).status).toBe(400);
    const guesser = "198.51.100.7";
    for (let attempt = 0; attempt < 8; attempt++) expect((await signIn(site, `AAAA-BBBB-CCCC-DDD${attempt + 2}`, guesser)).reply.status).toBe(401);
    expect((await signIn(site, STAFF_KEY, guesser)).reply.status).toBe(429);
  });

  it("records the jobs that left no name before", async () => {
    const site = new Installation();
    site.settings.OPERATIONS_FEATURES = "service,waitlist,arrival";
    const { owner, key } = await add(site, "Asha");
    const { browser: asha } = await signIn(site, key);
    const guest = await site.guest(2);
    await guest.ok("request", { kind: "napkins" });
    const requestId = (await asha.read("staff")).requests[0].id;
    for (let twice = 0; twice < 2; twice++) await asha.ok("acknowledgeRequest", { requestId });
    for (let twice = 0; twice < 2; twice++) await asha.ok("resolveRequest", { requestId });
    const { history } = await owner.read("team");
    const mine = history.filter((entry: { who: string }) => entry.who === "Asha").map((entry: { what: string }) => entry.what);
    expect(mine.sort()).toEqual(["resolved a guest request", "went to a guest request"]); // once each
  });

  it("keeps earlier sign-ins working when the new table is added", async () => {
    const site = new Installation({ migrations: migrationFiles.filter((name) => name < "0010"), seed: false });
    site.sqlite.exec("INSERT INTO staff_sessions VALUES ('earlier', 1, 9999999999999, NULL); INSERT INTO staff_audit VALUES ('a', 'staff:earlier1', 'tableCodeChange', 'table:4', '', 5)");
    for (const name of migrationFiles.filter((entry) => entry >= "0010")) site.sqlite.exec(readMigration(name));
    site.seedCatalog();
    expect(site.value("SELECT COUNT(*) FROM staff_sessions WHERE member_id IS NULL")).toBe(1);
    const { history } = await (await site.staff()).read("team");
    expect(history).toMatchObject([{ who: null, what: "replaced the table’s QR code", table: 4 }]);
  });

  it("refuses a sign-in whose person is not in the list at all", async () => {
    const site = new Installation();
    const { key } = await add(site, "Asha");
    const { browser: asha } = await signIn(site, key);
    site.sqlite.exec("UPDATE staff_sessions SET member_id = 'nobody' WHERE member_id IS NOT NULL");
    expect((await asha.get("staff")).status).toBe(401);
  });

  it("does not change who may confirm money", async () => {
    const site = new Installation();
    const { guest } = await servedBill(site, 200);
    await guest.ok("payment", { method: "cash", tip: 0, split: 1 });
    expect((await guest.post("settle", { sessionId: site.value<string>("SELECT id FROM visits") })).status).toBe(401);
  });
});

describe("a key for the kitchen", () => {
  const open = async () => {
    const site = new Installation();
    site.settings.OPERATIONS_FEATURES = "arrival,waitlist,preorders,service,sharedtable";
    const { owner, id, key } = await add(site, "Ravi", "kitchen");
    const { browser: kitchen } = await signIn(site, key);
    const guest = site.browser();
    await guest.scan(5, "Meera Guest");
    const { body } = await guest.order([{ menuId: DISH.paneerBiryani, note: "No nuts" }]);
    return { site, owner, id, key, kitchen, guest, order: body.order as { id: string; total: number } };
  };

  it("shows the dishes to cook, and nothing about guests, money or codes", async () => {
    const { site, owner, kitchen, guest, order } = await open();
    await guest.ok("request", { kind: "water", note: "for the baby" });
    const nothing = {
      me: { name: "Ravi", role: "kitchen" },
      orders: [],
      requests: [],
      sessions: [],
      shares: [],
      stats: { activeTables: 0, pendingOrders: 0, openRequests: 0, revenue: 0 },
      paymentReviews: [],
      tableCodes: {},
      operations: null,
    };
    expect(await kitchen.read("staff")).toEqual(nothing); // not accepted yet
    await owner.ok("orderStatus", { orderId: order.id, status: "cooking" });
    const seen = await kitchen.read("staff");
    const [dish] = seen.orders[0].items;
    expect(seen).toEqual({
      ...nothing,
      orders: [
        {
          id: order.id,
          sessionId: "",
          tableNumber: 5,
          guestName: "",
          status: "cooking",
          total: 0,
          createdAt: site.now,
          updatedAt: site.now,
          estimatedReadyAt: null,
          items: [{ id: dish.id, menuId: DISH.paneerBiryani, name: dish.name, quantity: 1, portion: "full", spice: dish.spice, note: "No nuts", station: dish.station, unitPrice: 0, total: 0 }],
          stationStates: { [dish.station]: "cooking" },
        },
      ],
    });
    // The same dish on the full desk, so the list above is known to leave something out.
    const [full] = (await owner.read("staff")).orders;
    expect(full).toMatchObject({ guestName: "Meera Guest", total: order.total, items: [{ total: order.total }] });
    expect(order.total).toBeGreaterThan(0);
  });

  it("marks dishes ready, under the person's own name, and leaves serving to the floor", async () => {
    const { owner, kitchen, order } = await open();
    const step = async (status: string) => (await kitchen.post("orderStatus", { orderId: order.id, status })).status;
    expect(await step("cooking")).toBe(403);
    expect(await step("cancelled")).toBe(403);
    await owner.ok("orderStatus", { orderId: order.id, status: "cooking" });
    const [station] = Object.keys((await kitchen.read("staff")).orders[0].stationStates);
    expect(await kitchen.ok("stationReady", { orderId: order.id, station })).toEqual({ ready: true, orderReady: true });
    expect(await step("ready")).toBe(200); // a second tap
    expect((await kitchen.read("staff")).orders).toMatchObject([{ id: order.id, status: "ready" }]);
    expect(await step("served")).toBe(403);
    await owner.ok("orderStatus", { orderId: order.id, status: "served" });
    expect((await kitchen.read("staff")).orders).toEqual([]);
    const { history, members } = await owner.read("team");
    expect(members).toMatchObject([{ name: "Ravi", role: "kitchen", signedIn: true }]);
    const lines = history.map((entry: { who: string | null; what: string }) => `${entry.who ?? "main"}: ${entry.what}`);
    expect(lines).toContain(`Ravi: marked ${station} ready`);
    expect(lines).toContain("main: added Ravi (kitchen only) to the team");
  });

  it("opens nothing else, whatever is sent", async () => {
    const { site, kitchen, order } = await open();
    const tables = ["visits", "orders", "settlements", "table_codes", "staff_members", "staff_audit", "reservation_policy", "dish_overrides", "service_requests"].filter((name) =>
      site.value("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?", name),
    );
    const everything = () => JSON.stringify(tables.map((name) => site.sqlite.prepare(`SELECT * FROM ${name}`).all()));
    const before = everything();
    const allowed = ["staff", "orderStatus", "stationReady"];
    const { reads, changes } = staffActions;
    expect([...reads, ...changes]).toEqual(expect.arrayContaining(allowed));
    for (const action of reads.filter((name) => !allowed.includes(name))) expect((await kitchen.get(action)).status, action).toBe(403);
    for (const action of changes.filter((name) => !allowed.includes(name))) {
      const refused = await kitchen.post(action, { orderId: order.id, table: 5, name: "X", role: "full", status: "ready" });
      expect([refused.status, refused.body.code], action).toEqual([403, "kitchen_only"]);
    }
    for (const status of [undefined, null, ["ready"], { ready: 1 }, "READY", "served"]) expect((await kitchen.post("orderStatus", { orderId: order.id, status })).status).toBe(403);
    expect(everything()).toBe(before);
  });

  it("does not make its holder staff at a guest's table", async () => {
    const { site, kitchen, owner } = await open();
    const seat = { table: 7, tableCode: site.tableCode(7), name: "Friend" };
    const asGuest = await site.browser().post("session", seat);
    const asKitchen = await kitchen.post("session", seat);
    expect([asKitchen.status, asKitchen.body.code]).toEqual([asGuest.status, asGuest.body.code]);
    expect(asKitchen.status).toBeGreaterThanOrEqual(400);
    expect((await owner.post("session", seat)).status).toBe(200);
  });

  it("stays a kitchen key when it is replaced, and is chosen only from the two kinds", async () => {
    const { site, owner, id } = await open();
    const { key } = await owner.ok<{ key: string }>("teamKey", { id });
    const { browser } = await signIn(site, key);
    expect((await browser.read("staff")).me.role).toBe("kitchen");
    for (const role of ["owner", "manager", "", null, 1, ["full"]]) expect((await owner.post("teamAdd", { name: "Someone", role })).status, String(role)).toBe(400);
    const { key: full } = await owner.ok<{ key: string }>("teamAdd", { name: "Old page" }); // sends no kind
    expect((await (await signIn(site, full)).browser.read("staff")).me.role).toBe("full");
  });

  it("leaves everybody who already had a key as they were", async () => {
    const before = migrationFiles.filter((name) => name < "0014");
    const site = new Installation({ migrations: before, seed: false });
    site.sqlite.exec("INSERT INTO staff_members (id, name, key_hash, created_at) VALUES ('m1', 'Asha', 'h', 1); INSERT INTO staff_sessions (id, member_id, created_at, expires_at) VALUES ('s1', 'm1', 1, 9999999999999)");
    for (const name of migrationFiles.filter((entry) => !before.includes(entry))) site.sqlite.exec(readMigration(name));
    expect((await (await site.staff()).read("team")).members).toMatchObject([{ name: "Asha", role: "full", signedIn: true }]);
  });
});
