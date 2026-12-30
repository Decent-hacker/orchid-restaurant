import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "../lib/shared/booking";
import { type Browser, Installation } from "./harness";

const DAY = "2026-12-05";
const key = () => crypto.randomUUID();
const form = (extra: Record<string, unknown> = {}) => ({ name: "Asha Test", phone: "9000000001", email: "", notes: "", day: DAY, start: 660, guests: 4, key: key(), ...extra });

async function open(change: Record<string, unknown> = {}) {
  const site = new Installation({ seed: false });
  const staff = await site.staff();
  await configure(staff, change);
  return { site, staff, guest: site.browser() };
}
async function configure(staff: Browser, change: Record<string, unknown> = {}) {
  const { version } = await staff.ok("reservationAdminConfig");
  await staff.ok("reservationAdminSave", { policy: { ...DEFAULT_POLICY, enabled: true, tables: [{ id: "1", seats: 4, area: "", active: true }], ...change }, version });
}
const slots = async (browser: Browser, guests = 4, day = DAY) => (await browser.ok("reservationSlots", { day, guests })).slots as number[];

describe("booking settings (10.2)", () => {
  it("is closed by default and refuses bookings until staff open it", async () => {
    const site = new Installation({ seed: false });
    const guest = site.browser();
    expect(await guest.ok("reservationSlots", { day: DAY, guests: 2 })).toMatchObject({ slots: [], enabled: false });
    expect((await guest.post("reservationCreate", form())).body.code).toBe("bookings_closed");
    expect((await guest.post("reservationAdminConfig")).status).toBe(401);
  });

  it("asks for the bot check before holding a table, once its keys are set", async () => {
    const { site, guest } = await open();
    expect((await guest.ok("reservationSlots", { day: DAY, guests: 4 })).challengeKey).toBeNull();
    Object.assign(site.settings, { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret" });
    expect((await guest.ok("reservationSlots", { day: DAY, guests: 4 })).challengeKey).toBe("site");
    let answer: object = { success: true, hostname: "orchid.test", action: "checkout" };
    let asked = 0;
    site.outside = async () => (asked++, Response.json(answer));
    expect((await guest.post("reservationCreate", form())).body.code).toBe("challenge_failed");
    expect(asked).toBe(0);
    expect((await guest.post("reservationCreate", form({ challengeToken: "t" }))).body.code).toBe("challenge_failed"); // a token from checkout
    expect(site.value("SELECT COUNT(*) FROM reservations")).toBe(0);
    answer = { success: true, hostname: "orchid.test", action: "booking" };
    const sent = form({ challengeToken: "t" });
    const { booking } = await guest.ok("reservationCreate", sent);
    expect(booking.status).toBe("pending");
    expect((await guest.ok("reservationCreate", sent)).booking.id).toBe(booking.id); // a retry needs no second check
    expect(asked).toBe(2);
  });

  it("stays closed on the live site until the bot check is set up, and tells the team why", async () => {
    const { site, staff, guest } = await open();
    const { booking } = await guest.ok("reservationCreate", form());
    expect((await staff.ok("reservationAdminConfig")).formsOpen).toBe(true);
    for (const ENVIRONMENT of ["production", undefined, "live"]) {
      Object.assign(site.settings, { ENVIRONMENT, STAFF_ACCESS_KEY: "a-production-key-of-24-letters" });
      expect(await guest.ok("reservationSlots", { day: DAY, guests: 4 })).toMatchObject({ slots: [], enabled: false });
      expect((await guest.post("reservationCreate", form({ start: 840, challengeToken: "made-up" }))).body.code).toBe("bookings_closed");
      const tablet = site.browser();
      await tablet.ok("staffLogin", { key: "a-production-key-of-24-letters" });
      expect(await tablet.ok("reservationAdminConfig")).toMatchObject({ policy: { enabled: true }, formsOpen: false });
      expect((await tablet.ok("reservationAdminList", { day: DAY })).rows).toMatchObject([{ id: booking.id }]); // the desk itself works
    }
    Object.assign(site.settings, { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret" });
    site.outside = async () => Response.json({ success: true, hostname: "orchid.test", action: "booking" });
    expect((await guest.post("reservationCreate", form({ start: 840 }))).body.code).toBe("challenge_failed");
    expect((await guest.ok("reservationCreate", form({ start: 840, challengeToken: "t" }))).booking.status).toBe("pending");
  });

  it("does not let a program use up what real guests on the same connection may do", async () => {
    const { site, guest } = await open();
    Object.assign(site.settings, { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret" });
    site.outside = async (_url, init) => Response.json({ success: String(init?.body).includes("real"), hostname: "orchid.test", action: "booking" });
    for (let attempt = 0; attempt < 30; attempt++) expect((await guest.post("reservationCreate", form({ challengeToken: "bot" }))).status).toBe(403);
    expect((await guest.ok("reservationCreate", form({ challengeToken: "real" }))).booking.status).toBe("pending");
  });

  it("answers settings with empty rows like any other mistake in the form", async () => {
    const { staff } = await open();
    const { policy, version } = await staff.ok("reservationAdminConfig");
    for (const change of [{ tables: [null] }, { tables: [...policy.tables, null] }, { blocks: [null] }, { blocks: ["x"] }, { tables: [5] }, { tables: null }, { blocks: null }]) {
      const reply = await staff.post("reservationAdminSave", { policy: { ...policy, ...change }, version });
      expect([reply.status, reply.body.code], JSON.stringify(change)).toEqual([400, "invalid_input"]);
    }
    expect(await staff.ok("reservationAdminConfig")).toMatchObject({ policy, version });
  });

  it("removes times for closures, inactive tables, notice and the horizon", async () => {
    const { site, staff, guest } = await open();
    const all = await slots(guest);
    expect([all[0], all.at(-1)]).toEqual([660, 22 * 60 - 90]);
    await configure(staff, { blocks: [{ day: DAY, start: 13 * 60, end: 14 * 60 }] });
    expect((await slots(guest)).filter((start) => start > 690 && start < 840)).toEqual([]);
    expect(await slots(guest, 4, "2026-12-06")).toEqual(all);
    await configure(staff, { blocks: [{ day: DAY, start: 0, end: 1439 }] });
    expect(await slots(guest)).toEqual([]);
    await configure(staff, { tables: [{ id: "1", seats: 4, area: "", active: false }] });
    expect(await slots(guest)).toEqual([]);
    await configure(staff);
    expect((await slots(guest, 4, "2026-12-01"))[0]).toBe(750); // 11:30 now, one hour notice
    expect(await slots(guest, 4, "2026-11-30")).toEqual([]);
    expect(await slots(guest, 4, "2027-01-01")).toEqual([]);
    site.minutes(60 * 24);
    expect((await slots(guest, 4, "2027-01-01")).length).toBeGreaterThan(0);
  });

  it("rejects impossible rules and stale saves", async () => {
    const { staff } = await open();
    const { policy, version } = await staff.ok("reservationAdminConfig");
    const table = policy.tables[0];
    for (const bad of [{ close: 700 }, { interval: 0 }, { interval: 7 }, { duration: -5 }, { tables: [] }, { tables: [table, table] }, { tables: [{ ...table, seats: 0 }] }, { blocks: [{ day: DAY, start: 100, end: 50 }] }, { blocks: [{ day: "2026-02-31", start: 0, end: 50 }] }, { enabled: "yes" }])
      expect((await staff.post("reservationAdminSave", { policy: { ...policy, ...bad }, version })).status, JSON.stringify(bad)).toBe(400);
    await staff.ok("reservationAdminSave", { policy, version });
    expect((await staff.post("reservationAdminSave", { policy, version })).body.code).toBe("settings_changed");
  });
});

describe("availability (10.3)", () => {
  it("never joins two small tables, and blocks the visit plus its buffer", async () => {
    const { staff, guest } = await open({ tables: ["1", "2"].map((id) => ({ id, seats: 2, area: "", active: true })) });
    expect(await slots(guest, 4)).toEqual([]);
    expect((await guest.post("reservationCreate", form())).body.code).toBe("party_too_large");
    await configure(staff);
    await guest.ok("reservationCreate", form({ start: 660 }));
    expect((await slots(guest))[0]).toBe(780); // 11:00 plus 90 and 15 minutes blocks 12:30, so 13:00 is next
  });

  it("uses the smallest table that fits and reports when a time is full", async () => {
    const { guest } = await open({ tables: [{ id: "big", seats: 8, area: "", active: true }, { id: "small", seats: 2, area: "", active: true }] });
    expect((await guest.ok("reservationCreate", form({ guests: 2 }))).booking.place).toBe("small");
    expect((await guest.ok("reservationCreate", form({ guests: 2 }))).booking.place).toBe("big");
    const full = await guest.post("reservationCreate", form({ guests: 2 }));
    expect(full.status).toBe(409);
    expect(full.body.error).toBe("This time slot is fully booked. Please choose another available time.");
    expect(full.body.slots[0]).toBe(780);
  });

  it("refuses past dates, off-grid times and bad contact details", async () => {
    const { site, guest } = await open();
    for (const bad of [{ day: "2026-11-01" }, { day: "05/12/2026" }, { start: 661 }, { start: 1380 }, { phone: "12345" }, { phone: "0123456789" }, { name: "" }, { email: "nope" }, { guests: 0 }, { guests: 101 }, { notes: "a".repeat(501) }, { key: "short" }])
      expect((await guest.post("reservationCreate", form(bad))).status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
    expect(site.value("SELECT COUNT(*) FROM reservations")).toBe(0);
    expect(site.value("SELECT COUNT(*) FROM table_occupancy")).toBe(0);
  });
});

describe("booking (10.4, 10.5, 10.7)", () => {
  it("gives the last table to exactly one of many simultaneous guests", async () => {
    const { site } = await open();
    const forms = Array.from({ length: 8 }, () => form());
    const replies = await Promise.all(forms.map((body, index) => site.browser(`198.51.100.${index}`).post("reservationCreate", body)));
    const winners = replies.filter((reply) => reply.status === 200);
    expect(winners).toHaveLength(1);
    expect(replies.filter((reply) => reply.body.code === "slot_full")).toHaveLength(7);
    const winner = replies.indexOf(winners[0]!);
    const retry = await site.browser(`198.51.100.${winner}`).ok("reservationCreate", forms[winner]);
    expect(retry.booking.id).toBe(winners[0]!.body.booking.id);
    expect(site.value("SELECT COUNT(*) FROM reservations")).toBe(1);
    expect(site.value("SELECT COUNT(*) FROM table_occupancy")).toBe(21); // 105 minutes in five-minute cells
  });

  it("cannot double book even when availability was read before another guest booked", async () => {
    const { site } = await open();
    const batch = site.db.batch.bind(site.db);
    let waiting: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => (waiting = resolve));
    let arrivals = 0;
    // Holds both writes until both requests have finished reading, which is the worst case.
    site.db.batch = async (statements) => {
      if (++arrivals === 2) waiting!();
      await gate;
      return batch(statements);
    };
    const replies = await Promise.all([site.browser("10.1.1.1").post("reservationCreate", form()), site.browser("10.1.1.2").post("reservationCreate", form())]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
    expect(site.value("SELECT COUNT(*) FROM reservations")).toBe(1);
  });

  it("needs both the reference and the private code", async () => {
    const { guest } = await open();
    const details = form();
    const { booking } = await guest.ok("reservationCreate", details);
    expect(booking).toMatchObject({ name: "Asha Test", day: DAY, start: 660, guests: 4, status: "pending" });
    expect(booking).not.toHaveProperty("phone");
    const wrong = [await guest.post("reservationGet", { id: booking.id, key: key() }), await guest.post("reservationGet", { id: "RES-UNKNOWN1", key: details.key })];
    for (const reply of wrong) expect([reply.status, reply.body.error]).toEqual([404, wrong[0]!.body.error]);
    expect((await guest.ok("reservationGet", { id: booking.id, key: details.key })).booking.id).toBe(booking.id);
  });

  it("keeps the original when a move fails, and frees the table on cancel", async () => {
    const { site, guest } = await open();
    const mine = form({ start: 660 });
    const { booking } = await guest.ok("reservationCreate", mine);
    await guest.ok("reservationCreate", form({ start: 780 }));
    const access = { id: booking.id, key: mine.key };
    expect((await guest.post("reservationMove", { ...access, day: DAY, start: 780 })).body.code).toBe("slot_full");
    expect((await guest.ok("reservationGet", access)).booking).toMatchObject({ start: 660, day: DAY });
    expect((await guest.ok("reservationSlots", { day: DAY, guests: 4, ...access })).slots).toContain(660);
    expect((await guest.ok("reservationMove", { ...access, day: DAY, start: 900 })).booking.start).toBe(900);
    expect(await slots(guest)).toContain(660);
    await guest.ok("reservationCancel", access);
    await guest.ok("reservationCancel", access);
    expect(await slots(guest)).toContain(900);
    expect((await guest.post("reservationMove", { ...access, day: DAY, start: 900 })).status).toBe(409);
    expect(site.value("SELECT COUNT(*) FROM table_occupancy WHERE owner_id = ?", booking.id)).toBe(0);
  });

  it("stops online changes at the cutoff", async () => {
    const { site, guest } = await open();
    const mine = form();
    const { booking } = await guest.ok("reservationCreate", mine);
    site.now = Date.parse(`${DAY}T03:31:00Z`); // 09:01 for an 11:00 booking with a two hour cutoff
    expect((await guest.post("reservationCancel", { id: booking.id, key: mine.key })).body.code).toBe("past_cutoff");
  });

  it("keeps one booking when the confirmation email fails", async () => {
    const { site, guest } = await open();
    Object.assign(site.settings, { RESEND_API_KEY: "test", RECEIPT_FROM: "orchid@example.test" });
    site.outside = async () => new Response("down", { status: 500 });
    const mine = form({ email: "guest@example.test" });
    const { booking } = await guest.ok("reservationCreate", mine);
    await guest.ok("reservationCreate", mine);
    expect(site.value("SELECT COUNT(*) FROM reservations")).toBe(1);
    expect(site.value("SELECT email_status FROM reservations")).toBe("failed");
    expect((await guest.ok("reservationGet", { id: booking.id, key: mine.key })).booking.id).toBe(booking.id);
  });
});

describe("staff reservations (10.6)", () => {
  it("allows only listed status changes and records who made each one", async () => {
    const { site, staff, guest } = await open();
    const { booking } = await guest.ok("reservationCreate", form());
    const change = async (status: string) => {
      const [row] = (await staff.ok("reservationAdminList", { day: DAY, upcoming: false, status: "", search: "", offset: 0 })).rows;
      return staff.post("reservationAdminStatus", { id: booking.id, revision: row.revision, status });
    };
    expect((await change("seated")).status).toBe(409);
    expect((await staff.post("reservationAdminStatus", { id: booking.id, revision: 9, status: "confirmed" })).body.code).toBe("booking_changed");
    for (const status of ["confirmed", "seated"]) {
      expect((await change(status)).status).toBe(200);
      expect(await slots(guest)).not.toContain(660);
    }
    expect((await change("cancelled")).status).toBe(409);
    expect((await change("completed")).status).toBe(200);
    expect(await slots(guest)).toContain(660);
    expect(site.value("SELECT GROUP_CONCAT(to_status) FROM (SELECT to_status FROM reservation_events ORDER BY rowid)")).toBe("pending,confirmed,seated,completed");
    expect(site.value("SELECT COUNT(*) FROM reservation_events WHERE actor LIKE 'staff:%'")).toBe(3);
  });

  it("searches, filters and pages, treating wildcards as text", async () => {
    const { site, staff } = await open({ tables: Array.from({ length: 12 }, (_, index) => ({ id: `${index + 1}`, seats: 4, area: "", active: true })) });
    for (let index = 0; index < 55; index++)
      await site.browser(`192.0.2.${index}`).ok("reservationCreate", form({ name: `Guest ${index}`, phone: `90000000${String(index).padStart(2, "0")}`, start: 660 + (index % 6) * 105 - (((index % 6) * 105) % 30), day: index < 30 ? DAY : "2026-12-06" }));
    const list = (extra: object) => staff.ok("reservationAdminList", { day: "", upcoming: false, status: "", search: "", offset: 0, ...extra });
    const first = await list({});
    expect([first.rows.length, first.more]).toEqual([50, true]);
    const second = await list({ offset: 50 });
    expect([second.rows.length, second.more]).toEqual([5, false]);
    expect((await list({ day: DAY })).rows).toHaveLength(30);
    expect((await list({ search: "Guest 54" })).rows).toHaveLength(1);
    expect((await list({ search: "9000000007" })).rows).toHaveLength(1);
    expect((await list({ search: "%" })).rows).toHaveLength(0);
    expect((await list({ status: "confirmed" })).rows).toHaveLength(0);
    expect((await list({ upcoming: true })).rows).toHaveLength(50);
  });
});
