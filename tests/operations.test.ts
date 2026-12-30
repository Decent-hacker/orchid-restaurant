import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "../lib/shared/booking";
import { type Browser, DISH, dish, Installation, line, migrationFiles, readMigration, servedBill } from "./harness";

const ALL = "arrival,waitlist,preorders,service";
const DAY = "2026-12-05";
const key = () => crypto.randomUUID();
const table = (id: string, seats = 4) => ({ id, seats, area: "", active: true });
const form = (extra: Record<string, unknown> = {}) => ({ name: "Asha Test", phone: "9000000001", day: DAY, start: 660, guests: 4, key: key(), ...extra });
const party = (extra: Record<string, unknown> = {}) => ({ name: "Ravi Test", phone: "9000000002", guests: 2, key: key(), ...extra });

async function open({ features = ALL, tables = [table("1"), table("2")], seed = false } = {}) {
  const site = new Installation({ seed });
  site.settings.OPERATIONS_FEATURES = features;
  const staff = await site.staff();
  const { version } = await staff.ok("reservationAdminConfig");
  await staff.ok("reservationAdminSave", { policy: { ...DEFAULT_POLICY, enabled: true, tables }, version });
  const desk = async () => (await staff.read("staff")).operations;
  return { site, staff, guest: site.browser(), desk };
}
const slots = async (browser: Browser, day = DAY, guests = 4) => (await browser.ok("reservationSlots", { day, guests })).slots as number[];
const at = (site: Installation, day: string, time: string) => (site.now = Date.parse(`${day}T${time}:00+05:30`));

describe("switches (11)", () => {
  it("answers like unknown actions while off, for guests and staff", async () => {
    const { staff, guest, site } = await open({ features: "", seed: true });
    for (const action of ["arrivalLink", "checkIn", "waitlistJoin", "waitlistStatus", "preorderGet", "preorderSave", "issueReport"])
      expect((await guest.post(action, { ...form(), id: "x", token: "x" })).body.code, action).toBe("unknown_action");
    for (const action of ["bookingTable", "tableClose", "waitlistOffer", "preorderReview", "acknowledgeRequest", "issueUpdate"])
      expect((await staff.post(action, {})).body.code, action).toBe("unknown_action");
    expect((await staff.read("staff")).operations).toBeNull();
    expect((await guest.read("menu")).features).toEqual([]);
    const { booking } = await guest.ok("reservationCreate", form({ occasion: "Birthday", seating: "Quiet corner" }));
    expect(site.value<string>("SELECT occasion || seating FROM reservations WHERE id = ?", booking.id)).toBe("");
    const diner = await site.guest();
    expect((await diner.post("request", { kind: "cutlery" })).status).toBe(400);
    expect(await diner.read("state")).not.toHaveProperty("issues");
  });

  it("needs a staff session for every staff action", async () => {
    const { guest } = await open();
    for (const action of ["bookingTable", "tableClose", "tableReopen", "waitlistOffer", "waitlistUpdate", "preorderReview", "acknowledgeRequest", "issueUpdate"])
      expect((await guest.post(action, {})).status, action).toBe(401);
  });
});

describe("arrival and reassignment (11.1)", () => {
  it("checks a guest in with a link that cannot manage the booking", async () => {
    const { site, guest } = await open();
    const code = key();
    const { booking } = await guest.ok("reservationCreate", form({ key: code, occasion: "Birthday", seating: "Quiet corner" }));
    expect((await guest.post("arrivalLink", { id: booking.id, key: key() })).status).toBe(404);
    const { token } = await guest.ok("arrivalLink", { id: booking.id, key: code });
    expect((await guest.post("reservationCancel", { id: booking.id, key: token })).status).toBe(404);
    const phone = site.browser();
    expect((await phone.post("checkIn", { token: `${token.slice(1)}0`, confirm: true })).status).toBe(404);
    expect((await phone.post("checkIn", { token, confirm: true })).body.code).toBe("too_early");
    at(site, DAY, "10:30");
    expect(await phone.ok("checkIn", { token })).toMatchObject({ arrived: false });
    expect((await phone.ok("checkIn", { token, confirm: true })).arrived).toBe(true);
    expect((await phone.ok("checkIn", { token, confirm: true })).arrived).toBe(true);
    const today = await site.staff();
    expect((await today.read("staff")).operations.arrivals).toMatchObject([{ id: booking.id, occasion: "Birthday", seating: "Quiet corner", arrivedAt: site.now }]);
  });

  it("lets guests with the right link in while somebody on the same Wi-Fi tries wrong ones", async () => {
    const { site, guest } = await open();
    const code = key();
    const { booking } = await guest.ok("reservationCreate", form({ key: code }));
    const { token } = await guest.ok("arrivalLink", { id: booking.id, key: code });
    at(site, DAY, "10:30");
    const replies = [];
    for (let attempt = 0; attempt < 31; attempt++) replies.push((await site.browser().post("checkIn", { token: `wrong-${attempt}` })).status);
    expect([replies[0], replies[29], replies[30]]).toEqual([404, 404, 429]);
    expect((await site.browser().ok("checkIn", { token, confirm: true })).arrived).toBe(true);
    // The booking itself, with its reference and private code, the same way.
    for (let attempt = 0; attempt < 61; attempt++) replies.push((await site.browser().post("reservationGet", { id: booking.id, key: key() })).status);
    expect(replies.at(-1)).toBe(429);
    expect((await site.browser().ok("reservationGet", { id: booking.id, key: code })).booking.id).toBe(booking.id);
  });

  it("records a no-show only after the grace period and never for a party that checked in", async () => {
    const { site, staff, guest } = await open();
    const code = key();
    const late = (await guest.ok("reservationCreate", form())).booking;
    const here = (await guest.ok("reservationCreate", form({ key: code }))).booking;
    for (const { id } of [late, here]) await staff.ok("reservationAdminStatus", { id, revision: 1, status: "confirmed" });
    at(site, DAY, "11:14");
    const { token } = await guest.ok("arrivalLink", { id: here.id, key: code });
    await guest.ok("checkIn", { token, confirm: true });
    const fresh = await site.staff();
    const noShow = (id: string) => fresh.post("reservationAdminStatus", { id, revision: 2, status: "no-show" });
    expect((await noShow(late.id)).body.code).toBe("too_early");
    site.minutes(1);
    expect(((await fresh.read("staff")).operations.arrivals as { id: string; overdue: boolean }[]).map((row) => [row.id, row.overdue])).toEqual([[here.id, false], [late.id, true]]);
    expect((await noShow(here.id)).body.code).toBe("already_arrived");
    expect(site.value("SELECT COUNT(*) FROM reservations WHERE status = 'no-show'")).toBe(0);
    expect((await noShow(late.id)).status).toBe(200);
  });

  it("moves a booking only to a table that fits and is free, and keeps the old one otherwise", async () => {
    const { site, staff, guest } = await open({ tables: [table("1"), table("2"), table("small", 2), table("3")] });
    const a = (await guest.ok("reservationCreate", form())).booking;
    const b = (await guest.ok("reservationCreate", form())).booking;
    const held = () => site.value("SELECT COUNT(*) FROM table_occupancy WHERE owner_id = ? AND table_id = '1'", a.id);
    const move = (to: string, revision = 1) => staff.post("bookingTable", { id: a.id, revision, table: to });
    expect([a.place, b.place]).toEqual(["1", "2"]);
    expect((await move("small")).body.code).toBe("table_too_small");
    expect((await move("2")).body.code).toBe("table_in_use");
    expect((await move("9")).status).toBe(404);
    expect(held()).toBe(21);
    expect((await move("3")).status).toBe(200);
    expect(held()).toBe(0);
    expect(site.value("SELECT COUNT(*) FROM table_occupancy WHERE owner_id = ? AND table_id = '3'", a.id)).toBe(21);
    expect((await move("1")).body.code).toBe("booking_changed");
  });

  it("does not move a booking onto guests who are still dining", async () => {
    const { site, guest } = await open();
    const { booking } = await guest.ok("reservationCreate", form());
    at(site, DAY, "10:55");
    await site.guest(2);
    const staff = await site.staff();
    expect((await staff.post("bookingTable", { id: booking.id, revision: 1, table: "2" })).body.code).toBe("table_in_use");
  });

  it("closes one table without touching the others, and never over a booking", async () => {
    const { staff, guest, desk } = await open();
    const { booking } = await guest.ok("reservationCreate", form());
    const close = (id: string, end = 780) => staff.post("tableClose", { table: id, day: DAY, start: 660, end, reason: "Repair" });
    expect((await close(booking.place)).body.code).toBe("table_in_use");
    const { id } = (await close("2")).body;
    expect((await slots(guest))[0]).toBe(780);
    expect((await desk()).closures).toMatchObject([{ id, table: "2", reason: "Repair" }]);
    await staff.ok("tableReopen", { id });
    expect((await slots(guest))[0]).toBe(660);
    expect((await close("2", 600)).status).toBe(400);
  });
});

describe("walk-in waitlist (11.2)", () => {
  const today = "2026-12-01"; // 11:30 now
  it("holds a table for 15 minutes against bookings and other parties, then lets it go", async () => {
    const { site, staff, guest, desk } = await open({ tables: [table("1")] });
    const first = party();
    const second = party({ name: "Second Test" });
    await guest.ok("waitlistJoin", first);
    site.now += 1000;
    expect((await guest.ok("waitlistJoin", second)).entry.ahead).toBe(1);
    const before = await slots(guest, today);
    const [one, two] = (await desk()).waitlist;
    await staff.ok("waitlistOffer", { id: one.id, revision: one.revision });
    expect((await guest.ok("waitlistStatus", first)).entry).toMatchObject({ status: "offered", table: "1", offerExpiresAt: site.now + 15 * 60_000 });
    expect((await staff.post("waitlistOffer", { id: two.id, revision: two.revision })).body.code).toBe("no_table");
    expect((await slots(guest, today))[0]).toBeGreaterThan(before[0]!);
    expect((await guest.post("reservationCreate", form({ day: today, start: before[0] }))).body.code).toBe("slot_full");
    site.minutes(14);
    expect((await guest.ok("waitlistStatus", first)).entry.status).toBe("offered");
    site.minutes(1);
    expect((await slots(guest, today)).length).toBeGreaterThan(0);
    expect(site.value("SELECT COUNT(*) FROM table_occupancy")).toBe(0);
    expect((await guest.ok("waitlistStatus", first)).entry).toMatchObject({ status: "expired", offerExpiresAt: null });
    expect((await staff.post("waitlistUpdate", { id: one.id, revision: one.revision + 2, status: "seated" })).body.code).toBe("not_allowed");
    expect((await guest.ok("waitlistRejoin", first)).entry).toMatchObject({ status: "waiting", ahead: 1, table: null });
    await staff.ok("waitlistOffer", { id: two.id, revision: two.revision });
  });

  it("seats and completes a party, keeping the table until then", async () => {
    const { site, staff, guest, desk } = await open({ tables: [table("1")] });
    await guest.ok("waitlistJoin", party());
    const row = async () => (await desk()).waitlist[0];
    const step = async (status: string) => staff.ok("waitlistUpdate", { id: (await row()).id, revision: (await row()).revision, status });
    await staff.ok("waitlistOffer", { id: (await row()).id, revision: 1 });
    await step("seated");
    site.minutes(20);
    expect((await row()).status).toBe("seated");
    expect(site.value("SELECT COUNT(*) FROM table_occupancy")).toBeGreaterThan(0);
    await step("completed");
    expect(site.value("SELECT COUNT(*) FROM table_occupancy")).toBe(0);
  });

  it("never offers a table with a booking coming up or guests already dining", async () => {
    const { site, staff, guest, desk } = await open({ tables: [table("1"), table("2")] });
    await guest.ok("reservationCreate", form({ day: today, start: 750 }));
    const diner = await site.guest(2);
    await guest.ok("waitlistJoin", party());
    const [row] = (await desk()).waitlist;
    expect((await staff.post("waitlistOffer", { id: row.id, revision: 1 })).body.code).toBe("no_table");
    expect(diner.token).toBeTruthy();
    expect((await staff.post("waitlistOffer", { id: row.id, revision: 1, table: "1" })).body.code).toBe("no_table");
  });

  it("shows a party only through its own link and joins once per link", async () => {
    const { site, guest } = await open();
    const mine = party();
    await guest.ok("waitlistJoin", mine);
    await guest.ok("waitlistJoin", mine);
    expect(site.value("SELECT COUNT(*) FROM waitlist")).toBe(1);
    expect((await guest.post("waitlistStatus", { key: key() })).status).toBe(404);
    expect(JSON.stringify(await guest.ok("waitlistStatus", mine))).not.toContain(mine.phone);
    expect(site.value<string>("SELECT key_hash FROM waitlist")).not.toBe(mine.key);
    expect((await guest.post("waitlistJoin", party({ guests: 9 }))).body.code).toBe("party_too_large");
  });

  it("keeps every waiting phone on one Wi-Fi up to date, also while somebody there tries wrong links", async () => {
    const { site } = await open();
    const waiting = Array.from({ length: 11 }, () => party());
    for (const mine of waiting) await site.browser().ok("waitlistJoin", mine);
    const wrong = [];
    // Ten minutes. Each page asks every ten seconds.
    for (let round = 0; round < 60; round++) {
      site.now += 10_000;
      for (const mine of waiting) expect((await site.browser().post("waitlistStatus", mine)).status, `round ${round}`).toBe(200);
      for (let guess = 0; guess < 2; guess++) wrong.push((await site.browser().post("waitlistStatus", { key: key() })).status);
    }
    expect(new Set(wrong)).toEqual(new Set([404, 429]));
  }, 30_000);

  it("stays closed on the live site until the bot check is set up, without losing those who already wait", async () => {
    const { site, guest } = await open();
    const early = party();
    await guest.ok("waitlistJoin", early);
    Object.assign(site.settings, { ENVIRONMENT: "production", STAFF_ACCESS_KEY: "a-production-key-of-24-letters" });
    expect((await guest.post("waitlistJoin", party({ challengeToken: "made-up" }))).body.code).toBe("waitlist_closed");
    expect((await guest.ok("waitlistJoin", early)).entry.status).toBe("waiting");
    expect((await guest.ok("waitlistStatus", early)).entry.status).toBe("waiting");
    const tablet = site.browser();
    await tablet.ok("staffLogin", { key: "a-production-key-of-24-letters" });
    expect((await tablet.read("staff")).operations).toMatchObject({ formsOpen: false, waitlist: [{ name: "Ravi Test" }] });
    site.minutes(1);
    Object.assign(site.settings, { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret" });
    site.outside = async () => Response.json({ success: true, hostname: "orchid.test", action: "waitlist" });
    expect((await guest.post("waitlistJoin", party())).body.code).toBe("challenge_failed");
    expect((await guest.ok("waitlistJoin", party({ challengeToken: "t" }))).entry.ahead).toBe(1);
    expect((await tablet.read("staff")).operations.formsOpen).toBe(true);
  });

  it("starts every day with an empty list, also when nobody marked yesterday's parties", async () => {
    const { site } = await open();
    const first = party();
    await site.browser().ok("waitlistJoin", first);
    for (let more = 1; more < 60; more++) await site.browser(`198.51.100.${more}`).ok("waitlistJoin", party());
    expect((await site.browser().post("waitlistJoin", party())).body.code).toBe("waitlist_full");
    site.minutes(11 * 60);
    expect((await site.browser().ok("waitlistStatus", first)).entry.status).toBe("waiting"); // a long evening
    site.minutes(60);
    const today = party({ name: "Today" });
    expect((await site.browser().ok("waitlistJoin", today)).entry).toMatchObject({ status: "waiting", ahead: 0 });
    expect((await site.browser().ok("waitlistStatus", first)).entry.status).toBe("left");
    expect((await (await site.staff()).read("staff")).operations.waitlist).toMatchObject([{ name: "Today" }]);
  });

  it("never hides a real party behind made-up ones", async () => {
    const { site, desk, staff } = await open();
    await site.browser().ok("waitlistJoin", party({ name: "First" }));
    const replies = [];
    const mine = [];
    // A program with many addresses, sending all it can.
    for (let from = 0; from < 4; from++)
      for (const made of Array.from({ length: 30 }, () => party({ name: "Bot" }))) {
        const reply = await site.browser(`198.51.100.${from}`).post("waitlistJoin", made);
        replies.push(reply.body.code ?? "joined");
        if (reply.status === 200) mine.push(made);
      }
    expect(replies.filter((reply) => reply === "joined")).toHaveLength(59);
    expect(replies.at(-1)).toBe("waitlist_full");
    const seen = (await desk()).waitlist;
    expect(seen).toHaveLength(60); // every one of them is on the staff screen
    expect(seen[0].name).toBe("First");
    // Leaving and coming back is no way around it.
    for (const made of mine.slice(0, 20)) await site.browser().ok("waitlistLeave", made);
    for (let more = 0; more < 20; more++) await site.browser("198.51.100.9").ok("waitlistJoin", party());
    expect((await site.browser().post("waitlistRejoin", mine[0])).body.code).toBe("waitlist_full");
    const [, bot] = (await desk()).waitlist;
    await staff.ok("waitlistUpdate", { id: bot.id, revision: bot.revision, status: "left" });
    await site.browser().ok("waitlistJoin", party({ name: "Last" }));
    expect((await desk()).waitlist.at(-1).name).toBe("Last");
  });
});

describe("reservation preorders (11.3)", () => {
  const items = () => [line({ menuId: DISH.paneerBiryani, quantity: 2 })];
  async function booked() {
    const setup = await open({ seed: true });
    const code = key();
    const { booking } = await setup.guest.ok("reservationCreate", form({ key: code }));
    const save = (value: unknown = items()) => setup.guest.post("preorderSave", { id: booking.id, key: code, items: value });
    const review = async (status: string, note = "") =>
      setup.staff.post("preorderReview", { id: booking.id, revision: (await setup.desk()).preorders[0]?.revision ?? 1, status, note });
    return { ...setup, id: booking.id as string, code, save, review };
  }

  it("creates no order, charge or kitchen ticket at any step", async () => {
    const { site, save, review, desk } = await booked();
    expect((await save()).body.preorder).toMatchObject({ status: "submitted", lines: [{ quantity: 2, unitPrice: 498 }] });
    expect((await review("handed-off")).status).toBe(409);
    expect((await review("approved")).status).toBe(200);
    expect((await save()).body.code).toBe("preorder_locked");
    expect((await review("handed-off")).status).toBe(200);
    for (const name of ["orders", "order_lines", "station_tickets", "settlements", "visits"]) expect(site.value(`SELECT COUNT(*) FROM ${name}`), name).toBe(0);
    expect((await desk()).preorders).toEqual([]);
  });

  it("refuses invalid and sold-out dishes, also at approval", async () => {
    const { staff, guest, id, code, save, review } = await booked();
    for (const bad of [[], "x", [line({ menuId: "nope" })], [line({ menuId: DISH.paneerBiryani, quantity: 0 })]]) expect((await save(bad)).status).toBeGreaterThanOrEqual(400);
    expect((await guest.ok("preorderGet", { id, key: code })).preorder).toBeNull();
    await save();
    await staff.ok("menuUpdate", { menuId: DISH.paneerBiryani, price: 498, halfPrice: null, available: false, addon: null });
    expect((await review("approved")).body.error).toContain("Paneer Biryani");
    expect((await review("rejected")).status).toBe(400);
    expect((await review("rejected", "Sold out today")).status).toBe(200);
    expect((await guest.ok("preorderGet", { id, key: code })).preorder).toMatchObject({ status: "rejected", staffNote: "Sold out today" });
    expect((await save()).body.code).toBe("menu_changed");
    expect((await save([line({ menuId: dish("Veg Biryani").id })])).status).toBe(200);
    expect((await guest.post("preorderGet", { id, key: key() })).status).toBe(404);
  });

  it("is cancelled together with its booking", async () => {
    const { guest, desk, id, code, save, review } = await booked();
    await save();
    await review("approved");
    await guest.ok("reservationCancel", { id, key: code });
    expect((await guest.ok("preorderGet", { id, key: code })).preorder.status).toBe("cancelled");
    expect((await desk()).preorders).toEqual([]);
  });
});

describe("menu and service (11.4)", () => {
  it("lists a sold-out dish but refuses it from an old cart", async () => {
    const { site, staff } = await open({ seed: true });
    const guest = await site.guest();
    await staff.ok("menuUpdate", { menuId: DISH.paneerBiryani, price: 498, halfPrice: null, available: false, addon: null });
    const { items, features } = await guest.read("menu");
    expect(features).toContain("service");
    expect(items.find((item: { id: string }) => item.id === DISH.paneerBiryani).available).toBe(false);
    expect((await guest.order([{ menuId: DISH.paneerBiryani }])).body.code).toBe("menu_changed");
  });

  it("keeps both notes when two guests ask for something at the same moment", async () => {
    const { site, staff } = await open({ seed: true });
    const guest = await site.guest();
    for (const note of ["High chair please", "A candle for the cake", "High chair please"]) await guest.ok("request", { kind: "other", note });
    expect((await staff.read("staff")).requests.map((row: { note: string }) => row.note)).toEqual(["High chair please / A candle for the cake"]);
  });

  it("takes cutlery and other requests with a note, and shows the guest when staff acknowledge", async () => {
    const { site, staff } = await open({ seed: true });
    const guest = await site.guest();
    await guest.ok("request", { kind: "cutlery" });
    const { request } = await guest.ok("request", { kind: "other", note: "High chair please" });
    expect((await staff.read("staff")).requests.map((row: { note: string }) => row.note)).toContain("High chair please");
    await staff.ok("acknowledgeRequest", { requestId: request.id });
    expect((await guest.read("state")).requests.find((row: { id: string }) => row.id === request.id)).toMatchObject({ status: "open", acknowledgedAt: site.now });
  });

  it("shows a private report to staff and to the phone that sent it, not to others at the table", async () => {
    const { site, staff, desk } = await open({ seed: true });
    const guest = await site.guest();
    const { code } = await guest.ok("invite");
    const friend = await site.guest(5, { inviteCode: code });
    const stranger = await site.guest(6);
    await guest.ok("issueReport", { category: "Food", message: "The dish was cold" });
    const [issue] = (await desk()).issues;
    expect(issue).toMatchObject({ tableNumber: 5, message: "The dish was cold", status: "open" });
    expect((await guest.read("state")).issues).toHaveLength(1);
    expect((await friend.read("state")).issues).toEqual([]);
    expect((await stranger.read("state")).issues).toEqual([]);
    await staff.ok("issueUpdate", { id: issue.id, status: "resolved" });
    expect((await guest.read("state")).issues[0].status).toBe("resolved");
    expect((await desk()).issues).toEqual([]);
  });
});

describe("upgrade (11.5)", () => {
  it("keeps every earlier record and the same open bills when 0008 is applied", async () => {
    const site = new Installation();
    site.settings.OPERATIONS_FEATURES = "";
    const { guest } = await servedBill(site, 500);
    await guest.ok("request", { kind: "water" });
    await guest.ok("reservationSlots", { day: DAY, guests: 2 });
    const earlier = migrationFiles.filter((name) => name < "0008");
    const old = new Installation({ migrations: earlier, seed: false });
    const tables = old.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => String(row.name));
    // Copy the working installation into the old schema, then upgrade it.
    old.sqlite.exec("PRAGMA foreign_keys = OFF");
    for (const name of tables) {
      const columns = old.sqlite.prepare(`PRAGMA table_info(${name})`).all().map((row) => String(row.name));
      const insert = old.sqlite.prepare(`INSERT INTO ${name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
      for (const row of site.sqlite.prepare(`SELECT ${columns.join(", ")} FROM ${name}`).all()) insert.run(...columns.map((column) => row[column]!));
    }
    old.sqlite.exec("PRAGMA foreign_keys = ON");
    const snapshot = () => Object.fromEntries(tables.map((name) => [name, old.value(`SELECT COUNT(*) FROM ${name}`)]));
    const before = snapshot();
    expect(before.orders).toBe(1);
    expect(before.dishes).toBe(265);
    for (const name of migrationFiles.filter((file) => file >= "0008")) old.sqlite.exec(readMigration(name));
    expect(snapshot()).toEqual(before);
    old.now = site.now;
    old.settings = site.settings;
    const same = old.browser();
    same.token = guest.token;
    expect(await same.read("state")).toEqual(await guest.read("state"));
  });
});
