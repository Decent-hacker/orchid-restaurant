import { describe, expect, it, vi } from "vitest";
import { DEFAULT_POLICY } from "../lib/shared/booking";
import { DISH, Installation, serveOrder } from "./harness";

const EVERYTHING = "arrival,waitlist,preorders,service,sharedtable";
const DAY = 24 * 60;
const key = () => crypto.randomUUID();
const tableNames = (site: Installation) =>
  (site.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map(({ name }) => name);
/** Every row of every table, as one text to search in. */
const whole = (site: Installation) => tableNames(site).map((name) => `${name}: ${JSON.stringify(site.sqlite.prepare(`SELECT * FROM ${name}`).all())}`).join("\n");
/** What a business has to keep: every bill to the paisa, how it was paid, the ratings and the points. */
const business = (site: Installation) =>
  [
    "SELECT id, table_number, status, payment_method, tip_paise, split_count, created_at, paid_at, closed_at, left_at FROM visits ORDER BY id",
    "SELECT * FROM orders ORDER BY id",
    "SELECT id, order_id, dish_id, name, portion, spice, quantity, unit_price_paise, total_paise FROM order_lines ORDER BY id",
    "SELECT id, visit_id, position, amount_paise, method, status, reference, paid_at FROM bill_shares ORDER BY id",
    "SELECT * FROM settlements ORDER BY id",
    "SELECT visit_id, number, created_at FROM receipts ORDER BY visit_id",
    "SELECT visit_id, member_id, rating FROM reviews ORDER BY member_id",
    "SELECT * FROM reward_ledger ORDER BY visit_id",
    "SELECT id, guests, day, start_minute, table_id, status FROM reservations ORDER BY id",
    "SELECT id, guests, status, joined_at FROM waitlist ORDER BY id",
    "SELECT id, actor, action, target FROM staff_audit WHERE action <> 'teamAdd' ORDER BY id",
  ].map((sql) => JSON.stringify(site.sqlite.prepare(sql).all()));

/** One evening in which guests leave something about themselves everywhere they can. */
async function evening() {
  const site = new Installation();
  site.settings.OPERATIONS_FEATURES = EVERYTHING;
  site.settings.BANK_TRANSFER_DETAILS = "TEST ONLY";
  const staff = await site.staff();
  const { version } = await staff.ok("reservationAdminConfig");
  await staff.ok("reservationAdminSave", { policy: { ...DEFAULT_POLICY, enabled: true, horizon: 365 }, version });

  // Two friends share a table, a bill and a complaint.
  const [host, friend] = [site.browser(), site.browser()];
  await host.scan(5, "Meera Hostname");
  await friend.scan(5, "Kabir Friendname");
  await host.ok("joinAnswer", { id: (await host.read("state")).party.waiting[0].id, accept: true });
  const { body } = await host.order([{ menuId: DISH.paneerBiryani, note: "nut allergy of Meera" }]);
  await host.ok("request", { kind: "water", note: "chair for Meera's baby" });
  await friend.ok("issueReport", { category: "Food", message: "Kabir found it cold" });
  await serveOrder(staff, body.order.id);
  const { shares } = await host.ok("splitBill", { tip: 20, names: ["Meera Payname", "Kabir Payname"] });
  await host.ok("sharePayment", { shareId: shares[0].id, method: "bank", reference: "UTR778899" });
  await friend.ok("sharePayment", { shareId: shares[1].id, method: "cash" });
  for (const share of shares) await staff.ok("settleShare", { shareId: share.id });
  await host.ok("review", { rating: 4, comment: "Lovely, says Meera Hostname" });
  await staff.ok("resetTable", { sessionId: site.value<string>("SELECT id FROM visits WHERE table_number = 5") });

  // Somebody without a number, seated by the team.
  await staff.ok("session", { table: 7, tableCode: site.tableCode(7), name: "Dadi Walkinname" });
  await staff.ok("resetTable", { sessionId: site.value<string>("SELECT id FROM visits WHERE table_number = 7") });

  // A bill from before tables were shared. Its receipt carries the names.
  site.settings.OPERATIONS_FEATURES = EVERYTHING.replace(",sharedtable", "");
  const old = await site.guest(6);
  const { body: placed } = await old.order([{ menuId: DISH.paneerBiryani }]);
  await serveOrder(staff, placed.order.id);
  const split = await old.ok("splitBill", { tip: 0, names: ["Zoya Papername", "a", "Asha (elder) Papername"] });
  for (const share of split.shares) {
    await old.ok("sharePayment", { shareId: share.id, method: "cash" });
    await staff.ok("settleShare", { shareId: share.id });
  }
  const paper = (await old.get("receipt")).body as string;
  site.settings.OPERATIONS_FEATURES = EVERYTHING;

  const booking = { name: "Farid Bookname", phone: "9000000071", email: "farid.bookname@example.com", notes: "sesame, says Farid", occasion: "Birthday", seating: "by Farid's window", guests: 2, day: "2026-12-05", start: 720, key: key() };
  const { id } = (await site.browser().ok("reservationCreate", booking)).booking;
  await site.browser().ok("preorderSave", { id, key: booking.key, items: [{ menuId: DISH.paneerBiryani, quantity: 1, portion: "full", spice: "mild", note: "soft for Farid", addOn: false }] });
  await staff.ok("preorderReview", { id, revision: 1, status: "rejected", note: "Sorry Farid, sold out" });
  const waiting = { name: "Gauri Waitname", phone: "9000000072", guests: 2, seating: "near Gauri's aunt", key: key() };
  await site.browser().ok("waitlistJoin", waiting);
  await site.browser().ok("waitlistLeave", waiting);

  const traces = ["Meera", "Kabir", "Zoya", "Papername", "Dadi", "Farid", "farid", "Gauri", "9000000071", "9000000072", host.phone, friend.phone];
  return { site, traces, paper };
}

describe("guests are forgotten once the restaurant has decided when", () => {
  it("removes every trace of who they were, and nothing about the business", async () => {
    const { site, traces, paper } = await evening();
    site.settings.GUEST_DATA_DAYS = "90";
    const before = business(site);
    for (const trace of traces) expect(whole(site), trace).toContain(trace);
    site.minutes(90 * DAY - 60);
    await site.staff();
    for (const trace of traces) expect(whole(site), trace).toContain(trace); // one hour too early
    site.minutes(6 * DAY); // past the day of the booking as well
    await site.staff();
    for (const trace of traces) expect(whole(site), trace).not.toContain(trace);
    expect(business(site)).toEqual(before);
    // The old receipt still adds up. Only the names on it are gone.
    const stored = site.value<string>("SELECT body FROM receipts WHERE body LIKE '%Guest 1 (paid)%'");
    const plain = (text: string) => text.replace(/^(Zoya Papername|a|Asha \(elder\) Papername|Guest \d) \(paid\) +/gm, "* ");
    expect(plain(stored)).toBe(plain(paper));
    expect(stored.match(/^Guest \d \(paid\)/gm)).toEqual(["Guest 1 (paid)", "Guest 2 (paid)", "Guest 3 (paid)"]);
    expect(site.sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("keeps everything until then, and when the number makes no sense", async () => {
    const { site } = await evening();
    site.minutes(800 * DAY);
    const names = () => tableNames(site).filter((name) => !["rate_limits", "staff_sessions", "settled_total"].includes(name)).map((name) => JSON.stringify(site.sqlite.prepare(`SELECT * FROM ${name}`).all()));
    const before = names();
    for (const GUEST_DATA_DAYS of [undefined, "", "0", "1", "29", "-90", "90.5", "90 days", "1e9", "null"]) {
      Object.assign(site.settings, { GUEST_DATA_DAYS });
      await site.staff();
      site.minutes(DAY);
      expect(names(), String(GUEST_DATA_DAYS)).toEqual(before);
    }
  });

  it("leaves everybody alone who is still a guest", async () => {
    const site = new Installation();
    site.settings.OPERATIONS_FEATURES = EVERYTHING;
    site.settings.GUEST_DATA_DAYS = "90";
    const staff = await site.staff();
    const { version } = await staff.ok("reservationAdminConfig");
    await staff.ok("reservationAdminSave", { policy: { ...DEFAULT_POLICY, enabled: true, horizon: 365 }, version });
    const owing = site.browser();
    await owing.scan(3, "Left Unpaid");
    const { body } = await owing.order([{ menuId: DISH.paneerBiryani }]);
    await serveOrder(staff, body.order.id);
    await staff.ok("guestsLeft", { sessionId: site.value<string>("SELECT id FROM visits WHERE table_number = 3") });
    await site.browser().ok("reservationCreate", { name: "Next Spring", phone: "9000000081", guests: 2, day: "2027-04-20", start: 720, key: key() });
    // A regular, who was here on the first day and again after eighty days.
    const phone = "9812345678";
    const visit = async (name: string) => {
      const guest = site.browser();
      guest.phone = phone;
      await guest.scan(4, name);
      const desk = await site.staff();
      await desk.ok("resetTable", { sessionId: site.value<string>("SELECT id FROM visits WHERE table_number = 4 AND status = 'open'") });
    };
    await visit("Regular First");
    site.minutes(80 * DAY);
    await visit("Regular Again");
    site.minutes(20 * DAY);
    await site.staff();
    const kept = whole(site);
    expect(kept).not.toContain("Regular First");
    for (const still of ["Left Unpaid", owing.phone, "Next Spring", "9000000081", "Regular Again", phone]) expect(kept, still).toContain(still);
    site.minutes(300 * DAY);
    await site.staff();
    const later = whole(site);
    for (const gone of ["Next Spring", "9000000081", "Regular Again", phone]) expect(later, gone).not.toContain(gone);
    for (const still of ["Left Unpaid", owing.phone]) expect(later, still).toContain(still); // the bill is still open
  });

  it("works through a long past in parts, a little at every sign-in", async () => {
    const site = new Installation({ seed: false });
    site.settings.GUEST_DATA_DAYS = "30";
    const old = site.now - 400 * DAY * 60_000;
    site.sqlite.exec(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2300)
      INSERT INTO visits (id, table_number, status, created_at) SELECT 'v' || i, 1, 'closed', ${old} + i FROM n;
      INSERT INTO visit_members (id, visit_id, role, token_hash, wallet_hash, name, created_at, expires_at) SELECT 'm' || id, id, 'host', 't' || id, 'w', 'Someone', 1, 2 FROM visits`);
    const named = () => site.value("SELECT COUNT(*) FROM visit_members WHERE name <> ''");
    const after = [];
    for (let signIn = 0; signIn < 4; signIn++) {
      await site.staff();
      after.push(named());
    }
    expect(after).toEqual([1300, 300, 0, 0]);
  });

  it("never stops anybody from signing in", async () => {
    const { site } = await evening();
    site.settings.GUEST_DATA_DAYS = "90";
    site.minutes(100 * DAY);
    site.sqlite.exec("ALTER TABLE guest_issues RENAME TO gone");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await site.staff();
    expect(quiet.mock.calls.map(([what]) => what)).toEqual(["upkeep_failed"]);
    quiet.mockRestore();
    expect(whole(site)).toContain("Meera Hostname"); // all of it or nothing
    site.sqlite.exec("ALTER TABLE gone RENAME TO guest_issues");
    await site.staff();
    expect(whole(site)).not.toContain("Meera Hostname");
  });
});
