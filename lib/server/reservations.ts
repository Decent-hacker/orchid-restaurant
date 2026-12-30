import {
  type Booking,
  type BookingPolicy,
  DEFAULT_POLICY,
  formatTime,
  kolkataEpochMinute,
  RESERVATION_STATUSES,
  type ReservationStatus,
  type StaffBooking,
  todayInKolkata,
  TRANSITIONS,
} from "../shared/booking";
import { AppError, type Context, isUniqueViolation, rows, type Statement } from "./context";
import { newCode, newId, sha256 } from "./crypto";
import { day as readDay, email as readEmail, type Input, integer, oneOf, phone as readPhone, text } from "./input";
import { challengeKey, emailEnabled, formsOpen, requireHuman, sendEmail } from "./integrations";
import { limit, limitReads } from "./limits";
import { claim, release, suitableTables, takenCells, visitCells } from "./occupancy";

export interface ReservationRow {
  id: string;
  key_hash: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  guests: number;
  day: string;
  start_minute: number;
  duration: number;
  buffer: number;
  table_id: string;
  status: ReservationStatus;
  revision: number;
  occasion: string;
  seating: string;
  arrived_at: number | null;
}

export async function loadPolicy(ctx: Context): Promise<{ policy: BookingPolicy; version: number }> {
  const row = await ctx.db.prepare("SELECT version, policy FROM reservation_policy WHERE id = 1").first<{ version: number; policy: string }>();
  if (row) return { policy: JSON.parse(row.policy) as BookingPolicy, version: row.version };
  await ctx.db
    .prepare("INSERT OR IGNORE INTO reservation_policy (id, version, policy, updated_at) VALUES (1, 1, ?, ?)")
    .bind(JSON.stringify(DEFAULT_POLICY), ctx.now)
    .run();
  return { policy: DEFAULT_POLICY, version: 1 };
}

/** Online booking needs the team's switch and, on the live site, the bot check. */
const isOpen = (ctx: Context, policy: BookingPolicy) => policy.enabled && formsOpen(ctx.settings);

const nowMinute = (ctx: Context) => ctx.now / 60_000;
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Start times the rules allow, before looking at which tables are free. */
function allowedStarts(ctx: Context, policy: BookingPolicy, day: string) {
  const today = todayInKolkata(ctx.now);
  if (day < today || day > addDays(today, policy.horizon)) return [];
  const starts: number[] = [];
  for (let start = policy.open; start + policy.duration <= policy.close; start += policy.interval) {
    if (kolkataEpochMinute(day, start) < nowMinute(ctx) + policy.notice) continue;
    if (policy.blocks.some((block) => block.day === day && start < block.end && start + policy.duration > block.start)) continue;
    starts.push(start);
  }
  return starts;
}

export async function availableSlots(ctx: Context, policy: BookingPolicy, day: string, guests: number, ignoreOwner = "") {
  const starts = allowedStarts(ctx, policy, day);
  const tables = suitableTables(policy, guests);
  if (!starts.length || !tables.length) return [];
  const cells = starts.map((start) => visitCells(day, start, policy.duration, policy.buffer));
  const taken = await takenCells(ctx, cells[0]![0]!, cells.at(-1)!.at(-1)!, ignoreOwner);
  return starts.filter((_, index) => tables.some((table) => !cells[index]!.some((cell) => taken.get(table.id)?.has(cell))));
}

export const publicBooking = (row: ReservationRow): Booking => ({
  id: row.id,
  name: row.name,
  guests: row.guests,
  day: row.day,
  start: row.start_minute,
  place: row.table_id,
  status: row.status,
});

const keyHash = (key: string) => sha256(`reservation:${key}`);
const readKey = (input: Input) => text(input, "key", { min: 16, max: 80, label: "Private management code" });

/** Both the reference and the private code are needed. One without the other reveals nothing. */
export async function findBooking(ctx: Context, input: Input) {
  const id = text(input, "id", { min: 1, max: 40, label: "Booking reference" }).toUpperCase();
  const row = await ctx.db
    .prepare("SELECT * FROM reservations WHERE id = ? AND key_hash = ?")
    .bind(id, await keyHash(text(input, "key", { min: 1, max: 80, label: "Private management code" })))
    .first<ReservationRow>();
  if (!row) {
    await limit(ctx, `booking-lookup:${ctx.network}`, 60, 600); // Wrong codes only, for the reason given in tables.ts.
    throw new AppError(404, "booking_not_found", "No booking matches that reference and private code.");
  }
  limitReads(ctx, `booking:${row.id}`, 60);
  return row;
}

export async function reservationSlots(ctx: Context, input: Input) {
  await limit(ctx, `booking-slots:${ctx.network}`, 240, 600);
  const { policy } = await loadPolicy(ctx);
  if (!isOpen(ctx, policy)) return { slots: [], enabled: false, challengeKey: null };
  const day = readDay(input, "day");
  const guests = integer(input, "guests", { min: 1, max: 100, label: "Guests" });
  const own = input.id && input.key ? (await findBooking(ctx, input)).id : "";
  return { slots: await availableSlots(ctx, policy, day, guests, own), enabled: true, challengeKey: challengeKey(ctx.settings) };
}

const closed = () => new AppError(409, "bookings_closed", "Online bookings are closed. Call Orchid on +91 91288 18825.");
const full = (slots: number[]) =>
  new AppError(409, "slot_full", "This time slot is fully booked. Please choose another available time.", { slots });

async function requireStart(ctx: Context, policy: BookingPolicy, day: string, start: number, guests: number) {
  if (!isOpen(ctx, policy)) throw closed();
  if (day < todayInKolkata(ctx.now)) throw new AppError(400, "past_date", "Choose a date from today onwards.");
  if (!allowedStarts(ctx, policy, day).includes(start))
    throw new AppError(409, "slot_unavailable", "That time is no longer available. Please choose another available time.");
  if (!suitableTables(policy, guests).length)
    throw new AppError(409, "party_too_large", "No single table seats a party of this size. Call Orchid on +91 91288 18825.");
}

const event = (ctx: Context, id: string, actor: string, from: string | null, to: string, detail = "") =>
  ctx.db
    .prepare(
      `INSERT INTO reservation_events (id, reservation_id, actor, from_status, to_status, detail, created_at)
       SELECT ?, id, ?, ?, ?, ?, ? FROM reservations WHERE id = ? AND updated_at = ?`,
    )
    .bind(newId(), actor, from, to, detail, ctx.now, id, ctx.now);

/** Sent only when arrivals are switched on. */
export interface BookingExtras {
  occasion?: string;
  seating?: string;
}

/**
 * Books one table. The booking and all of its five-minute cells are written together, so two guests
 * racing for the last table cannot both succeed. The guest's private code doubles as the retry key.
 */
export async function createReservation(ctx: Context, input: Input, extras?: BookingExtras) {
  const hash = await keyHash(readKey(input));
  const existing = () => ctx.db.prepare("SELECT * FROM reservations WHERE key_hash = ?").bind(hash).first<ReservationRow>();
  const repeated = await existing();
  if (repeated) return { booking: publicBooking(repeated) };

  const { policy, version } = await loadPolicy(ctx);
  if (!isOpen(ctx, policy)) throw closed();
  const name = text(input, "name", { min: 1, max: 100, label: "Name" });
  const phone = readPhone(input);
  const email = readEmail(input, "email", false);
  const notes = text(input, "notes", { max: 500, label: "Special requests", lines: true });
  const day = readDay(input, "day");
  const guests = integer(input, "guests", { min: 1, max: 100, label: "Guests" });
  const start = integer(input, "start", { min: 0, max: 1439, label: "Reservation time" });
  await requireStart(ctx, policy, day, start, guests);
  // A program could otherwise hold every table for weeks under made-up names. It is turned away before counting, so it
  // cannot use up what the real guests on the same connection may still do.
  await requireHuman(ctx, input.challengeToken, "booking");
  await limit(ctx, `booking-create:${ctx.network}`, 10, 3600);

  const cells = visitCells(day, start, policy.duration, policy.buffer);
  const taken = await takenCells(ctx, cells[0]!, cells.at(-1)!);
  for (const table of suitableTables(policy, guests)) {
    if (cells.some((cell) => taken.get(table.id)?.has(cell))) continue;
    const id = `RES-${newCode(8)}`;
    const statements: Statement[] = [
      ctx.db
        .prepare(
          `INSERT INTO reservations (id, key_hash, name, phone, email, notes, guests, day, start_minute, duration, buffer, table_id, status, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ? FROM reservation_policy WHERE id = 1 AND version = ?`,
        )
        .bind(id, hash, name, phone, email, notes, guests, day, start, policy.duration, policy.buffer, table.id, ctx.now, ctx.now, version),
      claim(ctx, table.id, cells, "reservation", id, "EXISTS (SELECT 1 FROM reservations WHERE id = ?)", id),
      event(ctx, id, "guest", null, "pending"),
    ];
    if (extras?.occasion || extras?.seating)
      statements.push(
        ctx.db
          .prepare("UPDATE reservations SET occasion = ?, seating = ? WHERE id = ?")
          .bind(extras.occasion ?? "", extras.seating ?? "", id),
      );
    try {
      const [created] = await ctx.db.batch(statements);
      if (created!.meta.changes !== 1)
        throw new AppError(409, "slot_unavailable", "The booking times just changed. Please choose a time again.");
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Either this same request already won, or someone else took the table. Try the next one.
      const winner = await existing();
      if (winner) return { booking: publicBooking(winner) };
      continue;
    }
    const booking = (await existing())!;
    await confirmByEmail(ctx, booking);
    return { booking: publicBooking(booking) };
  }
  throw full(await availableSlots(ctx, policy, day, guests));
}

/** Anyone can type anyone's address, so the name must not be able to carry a link or a message of its own. */
const plainName = (name: string) => name.replace(/[^\p{L}\p{M}\u200c\u200d'’ -]+/gu, " ").replace(/ +/g, " ").trim().slice(0, 40) || "Guest";

/** Optional. A booking never depends on whether this message is delivered. */
async function confirmByEmail(ctx: Context, booking: ReservationRow) {
  if (!booking.email || !emailEnabled(ctx.settings)) return;
  let outcome = "sent";
  try {
    await sendEmail(ctx, {
      to: booking.email,
      subject: `Orchid Restaurant booking request ${booking.id}`,
      text: [
        `Hello ${plainName(booking.name)},`,
        "",
        `We have your request for ${booking.guests} guests on ${booking.day} at ${formatTime(booking.start_minute)} IST.`,
        `Reference: ${booking.id}`,
        `Status: ${booking.status}`,
        "",
        "Your private management code is shown only on the website, so please keep it safe.",
        "Orchid Restaurant, Karma Complex, Ramchandrapur, Bihar Sharif. +91 91288 18825",
      ].join("\n"),
      key: `booking-${booking.id}`,
    });
  } catch {
    outcome = "failed";
  }
  await ctx.db.prepare("UPDATE reservations SET email_status = ? WHERE id = ?").bind(outcome, booking.id).run();
}

export const getReservation = async (ctx: Context, input: Input) => ({ booking: publicBooking(await findBooking(ctx, input)) });

export function requireChangeable(ctx: Context, policy: BookingPolicy, row: ReservationRow) {
  if (row.status !== "pending" && row.status !== "confirmed")
    throw new AppError(409, "booking_closed", `This booking is ${row.status} and can no longer be changed.`);
  if (kolkataEpochMinute(row.day, row.start_minute) - nowMinute(ctx) < policy.cutoff)
    throw new AppError(409, "past_cutoff", "It is too close to your booking to change it online. Call Orchid on +91 91288 18825.");
}

/** Moves a booking in one write. If the new time cannot be claimed, the original stays exactly as it was. */
export async function moveReservation(ctx: Context, input: Input) {
  const row = await findBooking(ctx, input);
  const { policy } = await loadPolicy(ctx);
  requireChangeable(ctx, policy, row);
  await limit(ctx, `booking-move:${row.id}`, 20, 600);
  const day = readDay(input, "day");
  const start = integer(input, "start", { min: 0, max: 1439, label: "Reservation time" });
  await requireStart(ctx, policy, day, start, row.guests);
  const cells = visitCells(day, start, policy.duration, policy.buffer);
  const taken = await takenCells(ctx, cells[0]!, cells.at(-1)!, row.id);
  for (const table of suitableTables(policy, row.guests)) {
    if (cells.some((cell) => taken.get(table.id)?.has(cell))) continue;
    if (await rebook(ctx, row, { day, start, tableId: table.id, duration: policy.duration, buffer: policy.buffer }, "guest"))
      return { booking: publicBooking({ ...row, day, start_minute: start, table_id: table.id }) };
  }
  throw full(await availableSlots(ctx, policy, day, row.guests, row.id));
}

/** Returns false when another party holds the table, and throws when the booking itself changed. */
export async function rebook(
  ctx: Context,
  row: ReservationRow,
  next: { day: string; start: number; tableId: string; duration: number; buffer: number },
  actor: string,
) {
  const mine = "EXISTS (SELECT 1 FROM reservations WHERE id = ? AND revision = ?)";
  const revision = row.revision + 1;
  try {
    const [updated] = await ctx.db.batch([
      ctx.db
        .prepare(
          `UPDATE reservations SET day = ?, start_minute = ?, duration = ?, buffer = ?, table_id = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND revision = ? AND status IN ('pending', 'confirmed')`,
        )
        .bind(next.day, next.start, next.duration, next.buffer, next.tableId, ctx.now, row.id, row.revision),
      release(ctx, row.id, mine, row.id, revision),
      claim(ctx, next.tableId, visitCells(next.day, next.start, next.duration, next.buffer), "reservation", row.id, mine, row.id, revision),
      event(ctx, row.id, actor, row.status, row.status, `moved to ${next.day} ${formatTime(next.start)} table ${next.tableId}`),
    ]);
    if (updated!.meta.changes !== 1)
      throw new AppError(409, "booking_changed", "This booking changed in the meantime. Refresh and try again.");
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

const HOLDS_TABLE: ReservationStatus[] = ["pending", "confirmed", "seated"];

async function changeStatus(ctx: Context, row: ReservationRow, status: ReservationStatus, actor: string) {
  const statements = [
    ctx.db
      .prepare("UPDATE reservations SET status = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? AND status = ?")
      .bind(status, ctx.now, row.id, row.revision, row.status),
    event(ctx, row.id, actor, row.status, status),
  ];
  const now = "EXISTS (SELECT 1 FROM reservations WHERE id = ? AND status = ?)";
  if (!HOLDS_TABLE.includes(status))
    statements.push(
      release(ctx, row.id, now, row.id, status),
      // A cancelled booking takes its unfinished preorder with it.
      ctx.db
        .prepare(`UPDATE preorders SET status = 'cancelled', revision = revision + 1, updated_at = ? WHERE reservation_id = ? AND status IN ('submitted', 'approved') AND ${now}`)
        .bind(ctx.now, row.id, row.id, status),
    );
  const [updated] = await ctx.db.batch(statements);
  if (updated!.meta.changes !== 1)
    throw new AppError(409, "booking_changed", "This booking changed in the meantime. Refresh and try again.");
  return { ...row, status, revision: row.revision + 1 };
}

export async function cancelReservation(ctx: Context, input: Input) {
  const row = await findBooking(ctx, input);
  if (row.status === "cancelled") return { booking: publicBooking(row) };
  requireChangeable(ctx, (await loadPolicy(ctx)).policy, row);
  return { booking: publicBooking(await changeStatus(ctx, row, "cancelled", "guest")) };
}

export async function adminConfig(ctx: Context) {
  return { ...(await loadPolicy(ctx)), formsOpen: formsOpen(ctx.settings) };
}

/** Checks every rule before saving, because these numbers decide which tables can be promised. */
function readPolicy(value: unknown): BookingPolicy {
  if (!value || typeof value !== "object") throw new AppError(400, "invalid_input", "Booking settings are not valid.");
  const input = value as Input;
  const invalid = (message: string) => new AppError(400, "invalid_input", message);
  const minutes = (key: string, min: number, max: number, label: string) => {
    const amount = integer(input, key, { min, max, label });
    if (amount % 5 !== 0) throw invalid(`${label} must be in steps of 5 minutes.`);
    return amount;
  };
  if (typeof input.enabled !== "boolean") throw invalid("Booking settings are not valid.");
  const open = minutes("open", 0, 1435, "Opening time");
  const close = minutes("close", 5, 1435, "Closing time");
  const interval = minutes("interval", 5, 240, "Slot interval");
  const duration = minutes("duration", 15, 480, "Visit duration");
  if (open + duration > close) throw invalid("One visit must fit between the opening and closing times.");
  if (!Array.isArray(input.tables) || input.tables.length < 1 || input.tables.length > 60) throw invalid("Add between 1 and 60 tables.");
  const entries = (list: unknown[]) => list.map((entry) => (entry ?? {}) as Input);
  const tables = entries(input.tables).map((table) => ({
    id: text(table, "id", { min: 1, max: 20, label: "Table" }),
    seats: integer(table, "seats", { min: 1, max: 100, label: "Seats" }),
    area: text(table, "area", { max: 60, label: "Area" }),
    active: table.active === true,
  }));
  if (new Set(tables.map((table) => table.id)).size !== tables.length) throw invalid("Each table needs its own name or number.");
  if (!Array.isArray(input.blocks) || input.blocks.length > 200) throw invalid("Closures are not valid.");
  const blocks = entries(input.blocks).map((block) => {
    const start = integer(block, "start", { min: 0, max: 1439, label: "Closure start" });
    const end = integer(block, "end", { min: 0, max: 1439, label: "Closure end" });
    if (end <= start) throw invalid("A closure must end after it starts.");
    return { day: readDay(block, "day"), start, end };
  });
  return {
    enabled: input.enabled,
    open,
    close,
    interval,
    duration,
    buffer: minutes("buffer", 0, 240, "Time between bookings"),
    notice: integer(input, "notice", { min: 0, max: 10_080, label: "Advance notice" }),
    horizon: integer(input, "horizon", { min: 0, max: 365, label: "Booking horizon" }),
    cutoff: integer(input, "cutoff", { min: 0, max: 10_080, label: "Change cutoff" }),
    tables,
    blocks,
  };
}

export async function adminSave(ctx: Context, actor: string, input: Input) {
  const policy = readPolicy(input.policy);
  const version = integer(input, "version", { min: 1, max: 1_000_000_000, label: "Settings version" });
  const [saved] = await ctx.db.batch([
    ctx.db
      .prepare("UPDATE reservation_policy SET policy = ?, version = version + 1, updated_at = ? WHERE id = 1 AND version = ?")
      .bind(JSON.stringify(policy), ctx.now, version),
    ctx.db
      .prepare("INSERT INTO staff_audit (id, actor, action, target, detail, created_at) SELECT ?, ?, 'reservationPolicy', 'policy', ?, ? WHERE changes() = 1")
      .bind(newId(), actor, `version ${version + 1}, bookings ${policy.enabled ? "open" : "closed"}`, ctx.now),
  ]);
  if (saved!.meta.changes !== 1)
    throw new AppError(409, "settings_changed", "Someone else saved these settings. Refresh the page and try again.");
  return { version: version + 1 };
}

const PAGE = 50;

export async function adminList(ctx: Context, input: Input) {
  const day = input.day ? readDay(input, "day") : null;
  const status = input.status ? oneOf(input, "status", RESERVATION_STATUSES, "Status") : null;
  const search = text(input, "search", { max: 100, label: "Search" });
  const offset = integer({ offset: input.offset ?? 0 }, "offset", { min: 0, max: 100_000, label: "Page" });
  const found = await rows<ReservationRow>(
    ctx.db
      .prepare(
        `SELECT * FROM reservations
         WHERE (?1 IS NULL OR day = ?1) AND (?2 = 0 OR (day >= ?3 AND status IN ('pending', 'confirmed'))) AND (?4 IS NULL OR status = ?4)
           AND (?5 = '' OR instr(lower(name), lower(?5)) OR instr(phone, ?5) OR instr(id, upper(?5)))
         ORDER BY day, start_minute, id LIMIT ?6 OFFSET ?7`,
      )
      .bind(day, input.upcoming === true ? 1 : 0, todayInKolkata(ctx.now), status, search, PAGE + 1, offset),
  );
  return {
    rows: found.slice(0, PAGE).map(adminRow),
    more: found.length > PAGE,
  };
}

export const adminRow = (row: ReservationRow): StaffBooking => ({
  ...publicBooking(row),
  phone: row.phone,
  email: row.email,
  notes: row.notes,
  revision: row.revision,
  occasion: row.occasion,
  seating: row.seating,
  arrivedAt: row.arrived_at,
});

export async function adminStatus(ctx: Context, actor: string, input: Input, check?: (row: ReservationRow, status: ReservationStatus) => void) {
  const id = text(input, "id", { min: 1, max: 40, label: "Booking reference" });
  const status = oneOf(input, "status", RESERVATION_STATUSES, "Status");
  const revision = integer(input, "revision", { min: 1, max: 1_000_000_000, label: "Booking version" });
  const row = await ctx.db.prepare("SELECT * FROM reservations WHERE id = ?").bind(id).first<ReservationRow>();
  if (!row) throw new AppError(404, "not_found", "That booking could not be found.");
  if (row.revision !== revision) throw new AppError(409, "booking_changed", "This booking changed in the meantime. Refresh and try again.");
  if (!TRANSITIONS[row.status]?.includes(status))
    throw new AppError(409, "not_allowed", `A ${row.status} booking cannot be marked ${status}.`);
  check?.(row, status);
  return { booking: adminRow(await changeStatus(ctx, row, status, actor)) };
}
