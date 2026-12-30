import { describe, expect, it, vi } from "vitest";
import { type Browser, DISH, Installation, migrationFiles, readMigration, servedBill, serveOrder } from "./harness";

/** Collects every statement from now on, and says which of them read something from end to end. */
function watch(site: Installation) {
  const seen = new Set<string>();
  const prepare = site.db.prepare.bind(site.db);
  site.db.prepare = (sql) => {
    seen.add(sql);
    return prepare(sql);
  };
  // Short by nature: the menu, table codes, lists sent along with a statement, the one-row total, and indexes that hold only what still waits.
  const short = /^SCAN (CONSTANT ROW|json_each|\(subquery|table_codes|settled_total|t$|\w+ USING (COVERING )?INDEX (dishes_position|service_requests_one_open|payment_events_waiting))/;
  return () =>
    [...seen]
      .filter((sql) => !/^\s*INSERT/i.test(sql)) // Their plans also list checks that run only after a broken reference.
      .flatMap((sql) => (site.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((step) => [step.detail, sql.replace(/\s+/g, " ").trim().slice(0, 90)]))
      .filter(([step]) => /^SCAN/.test(step!) && !short.test(step!));
}
const revenue = async (staff: Browser) => (await staff.read("staff")).stats.revenue as number;
const added = (site: Installation) => site.value("SELECT COALESCE(SUM(amount_paise), 0) FROM settlements") / 100;

describe("requests stay light however long the restaurant has been open", () => {
  it("never reads a growing table from end to end while serving guests", async () => {
    const site = new Installation();
    site.settings.OPERATIONS_FEATURES = "arrival,waitlist,preorders,service,sharedtable";
    const staff = await site.staff(); // The first sign-in of a day adds everything up once.
    const { key } = await staff.ok<{ key: string }>("teamAdd", { name: "Ravi", role: "kitchen" });
    const kitchen = site.browser();
    await kitchen.ok("staffLogin", { key });
    const whole = watch(site);
    const { policy, version } = await staff.ok("reservationAdminConfig");
    await staff.ok("reservationAdminSave", { policy: { ...policy, enabled: true }, version });
    const day = "2026-12-05";
    await staff.ok("reservationSlots", { day, guests: 2 });
    await staff.ok("reservationCreate", { name: "Asha", phone: "9000000001", day, start: 720, guests: 2, key: crypto.randomUUID() });
    const place = { name: "Ravi", phone: "9000000002", guests: 2, key: crypto.randomUUID() };
    await staff.ok("waitlistJoin", place);
    await staff.ok("waitlistStatus", place);
    const host = site.browser();
    await host.scan(5, "Asha");
    const friend = site.browser();
    await friend.scan(5, "Ravi");
    await friend.ok("joinStatus");
    await host.ok("request", { kind: "water" });
    const { operations } = await staff.read("staff");
    await staff.ok("joinReview", { id: operations.joins[0].id, accept: true });
    const { body } = await host.order([{ menuId: DISH.paneerBiryani }]);
    await kitchen.read("staff");
    await serveOrder(staff, body.order.id);
    site.settings.BANK_TRANSFER_DETAILS = "TEST ONLY";
    const { shares } = await host.ok("splitBill", { tip: 0, names: ["Asha", "Ravi"] });
    await friend.ok("sharePayment", { shareId: shares[0].id, method: "bank", reference: "UTR 1" });
    const sessionId = (await staff.read("staff")).sessions[0].id;
    await host.read("state");
    expect(whole()).toEqual([]);
    await staff.ok("settleShare", { shareId: shares[0].id });
    await staff.ok("resetTable", { sessionId }).catch(() => undefined);
    const other = await servedBill(site, 500, 7);
    await other.guest.ok("splitBill", { tip: 0, names: ["A", "B"] });
    await staff.ok("billReopen", { sessionId: site.value<string>("SELECT id FROM visits WHERE table_number = 7") });
    await other.guest.ok("payment", { tip: 0, split: 1, method: "cash" });
    await staff.ok("settle", { sessionId: site.value<string>("SELECT id FROM visits WHERE table_number = 7") });
    await staff.read("staff");
    expect(whole()).toEqual([]);
  });

  it("clears away old names without reading what is new or already cleared", async () => {
    const site = new Installation();
    site.settings.GUEST_DATA_DAYS = "90";
    const whole = watch(site);
    await site.staff();
    // Only the total is added up from the start, once a day. The rest are the parts of one receipt.
    expect(whole().filter(([step]) => !/^SCAN (settlements|paper)/.test(step!))).toEqual([]);
    // Removing a row makes the database look for everything that points at it, which no query plan shows.
    const tables = (site.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(({ name }) => name);
    const pointing = tables.flatMap((name) => (site.sqlite.prepare(`SELECT "table" AS target, "from" AS column FROM pragma_foreign_key_list('${name}')`).all() as { target: string; column: string }[]).map((key) => ({ name, ...key })));
    const removed = pointing.filter(({ target }) => ["diners", "phone_codes", "diner_passes", "join_requests"].includes(target));
    expect(removed.length).toBeGreaterThan(1);
    for (const { name, column } of removed) {
      const [plan] = site.sqlite.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM ${name} WHERE ${column} = ?`).all() as { detail: string }[];
      expect(plan!.detail, `${name}.${column}`).toMatch(/^SEARCH/);
    }
  });

  it("shows what was settled in all, to the paisa, through every way of paying", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 498.5);
    expect(await revenue(staff)).toBe(0);
    await guest.ok("payment", { tip: 1.5, split: 1, method: "cash" });
    const sessionId = site.value<string>("SELECT id FROM visits");
    await staff.ok("settle", { sessionId });
    expect((await staff.post("settle", { sessionId })).status).toBe(200); // a second tap
    expect(await revenue(staff)).toBe(500);
    const split = await servedBill(site, 1000, 6);
    const { shares } = await split.guest.ok("splitBill", { tip: 0, names: ["A", "B", "C"] });
    for (const share of shares.slice(0, 2)) {
      await split.guest.ok("sharePayment", { shareId: share.id, method: "cash" });
      await staff.ok("settleShare", { shareId: share.id });
    }
    expect(await revenue(staff)).toBe(added(site));
    // A payment written by an earlier release, which does not know about the total.
    site.sqlite.prepare("INSERT INTO settlements (id, visit_id, share_id, amount_paise, method, confirmed_by, created_at) SELECT 'earlier', visit_id, id, 77, 'cash', 'x', 1 FROM bill_shares WHERE paid_at IS NULL").run();
    expect(await revenue(staff)).toBe(added(site));
    const last = await servedBill(site, 10, 8);
    await last.guest.ok("payment", { tip: 0, split: 1, method: "cash" });
    await staff.ok("settle", { sessionId: site.value<string>("SELECT id FROM visits WHERE table_number = 8") });
    expect(await revenue(staff)).toBe(added(site));
    expect(site.value("SELECT amount_paise FROM settled_total") / 100).toBe(added(site)); // nothing is left to add up
  });

  it("adds everything up again once a day, and lets staff in even when that fails", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 500);
    await guest.ok("payment", { tip: 0, split: 1, method: "cash" });
    await staff.ok("settle", { sessionId: site.value<string>("SELECT id FROM visits") });
    site.sqlite.exec("UPDATE settlements SET amount_paise = 40000"); // corrected by hand
    await site.staff();
    expect(await revenue(staff)).toBe(500); // already done today
    site.minutes(24 * 60);
    expect(await revenue(await site.staff())).toBe(400);
    site.minutes(24 * 60);
    site.sqlite.exec("ALTER TABLE settled_total RENAME TO gone");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await site.staff();
    expect(quiet.mock.calls.map(([what]) => what)).toEqual(["upkeep_failed"]);
    quiet.mockRestore();
    site.sqlite.exec("ALTER TABLE gone RENAME TO settled_total; UPDATE settled_total SET amount_paise = 1");
    expect(await revenue(await site.staff())).toBe(400); // tried again at the next sign-in
  });

  it("counts everything that was settled before the total existed", async () => {
    const site = new Installation({ migrations: migrationFiles.filter((name) => name < "0013") });
    site.sqlite.exec("INSERT INTO visits (id, table_number, status, created_at, paid_at) VALUES ('v1', 1, 'paid', 1, 2), ('v2', 2, 'closed', 1, 2)");
    site.sqlite.exec("INSERT INTO settlements (id, visit_id, amount_paise, method, confirmed_by, created_at) VALUES ('a', 'v1', 12345, 'cash', 'x', 2), ('b', 'v2', 655, 'cash', 'x', 2)");
    for (const name of migrationFiles.filter((entry) => entry >= "0013")) site.sqlite.exec(readMigration(name));
    expect(await revenue(await site.staff())).toBe(130);
  });

  it("sends the dishes of open bills, and only the total of settled ones", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 200);
    const order = async () => (await staff.read("staff")).orders[0];
    expect((await order()).items).toHaveLength(1);
    await guest.ok("payment", { tip: 0, split: 1, method: "cash" });
    await staff.ok("settle", { sessionId: site.value<string>("SELECT id FROM visits") });
    expect(await order()).toMatchObject({ total: 200, status: "served", tableNumber: 5, items: [] });
    expect((await guest.read("state")).orders[0].items).toHaveLength(1);
  });
});
