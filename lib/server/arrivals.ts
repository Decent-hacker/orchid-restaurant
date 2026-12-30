import { type BookingPolicy, formatTime, kolkataEpochMinute, type ReservationStatus, todayInKolkata } from "../shared/booking";
import { EARLY_ARRIVAL_MINUTES, OCCASIONS, type TableClosure } from "../shared/operations";
import { record } from "./audit";
import { AppError, type Context, isUniqueViolation, rows } from "./context";
import { newId, sha256 } from "./crypto";
import { graceMinutes, isOn } from "./features";
import { day as readDay, type Input, integer, oneOf, text } from "./input";
import { limit, limitReads } from "./limits";
import { cellsBetween, claim, expireHolds, release, suitableTables } from "./occupancy";
import { adminRow, type BookingExtras, findBooking, loadPolicy, publicBooking, rebook, type ReservationRow } from "./reservations";

const nowMinute = (ctx: Context) => ctx.now / 60_000;
const startsAt = (row: ReservationRow) => kolkataEpochMinute(row.day, row.start_minute);

/** Requests only. The booking is made whether or not the team can meet them. */
export function bookingExtras(ctx: Context, input: Input): BookingExtras | undefined {
  if (!isOn(ctx, "arrival")) return undefined;
  return {
    occasion: input.occasion ? oneOf(input, "occasion", OCCASIONS, "Occasion") : "",
    seating: text(input, "seating", { max: 60, label: "Seating request" }),
  };
}

/** The link can only check a guest in. It cannot move or cancel the booking, unlike the management code. */
export async function arrivalLink(ctx: Context, input: Input) {
  const row = await findBooking(ctx, input);
  const token = await sha256(`arrival-link:${String(input.key)}`);
  await ctx.db.prepare("UPDATE reservations SET arrival_hash = ? WHERE id = ?").bind(await sha256(`arrival:${token}`), row.id).run();
  return { token };
}

export async function checkIn(ctx: Context, input: Input) {
  const token = text(input, "token", { min: 1, max: 80, label: "Check-in link" });
  const row = await ctx.db
    .prepare("SELECT * FROM reservations WHERE arrival_hash = ?")
    .bind(await sha256(`arrival:${token}`))
    .first<ReservationRow>();
  if (!row) {
    await limit(ctx, `check-in:${ctx.network}`, 30, 600); // Wrong links only, for the reason given in tables.ts.
    throw new AppError(404, "link_not_valid", "This check-in link is not valid. Show your booking reference to the team.");
  }
  limitReads(ctx, `check-in:${row.id}`, 30);
  if (row.status !== "pending" && row.status !== "confirmed")
    throw new AppError(409, "booking_closed", `This booking is ${row.status}. Please speak to the team.`);
  if (!row.arrived_at && input.confirm === true) {
    if (nowMinute(ctx) < startsAt(row) - EARLY_ARRIVAL_MINUTES)
      throw new AppError(409, "too_early", `Check-in opens at ${formatTime(row.start_minute - EARLY_ARRIVAL_MINUTES)} IST on ${row.day}.`);
    if (nowMinute(ctx) > startsAt(row) + row.duration)
      throw new AppError(409, "too_late", "This booking time has passed. Please speak to the team.");
    await ctx.db.prepare("UPDATE reservations SET arrived_at = ? WHERE id = ? AND arrived_at IS NULL").bind(ctx.now, row.id).run();
    row.arrived_at = ctx.now;
  }
  return { booking: publicBooking(row), arrived: Boolean(row.arrived_at) };
}

export const isOverdue = (ctx: Context, row: ReservationRow) =>
  row.status === "confirmed" && !row.arrived_at && nowMinute(ctx) >= startsAt(row) + graceMinutes(ctx);

/** With arrivals on, a party can only be marked as a no-show once it is overdue and has not checked in. */
export function checkNoShow(ctx: Context) {
  if (!isOn(ctx, "arrival")) return undefined;
  return (row: ReservationRow, status: ReservationStatus) => {
    if (status !== "no-show" || isOverdue(ctx, row)) return;
    throw row.arrived_at
      ? new AppError(409, "already_arrived", "This party has checked in, so it cannot be marked as a no-show.")
      : new AppError(409, "too_early", `A no-show can be recorded ${graceMinutes(ctx)} minutes after the booking time.`);
  };
}

export const staffBooking = (ctx: Context, row: ReservationRow) => ({ ...adminRow(row), overdue: isOverdue(ctx, row) });

/** Today's bookings still to be seated: checked in first, then by time. */
export async function todaysArrivals(ctx: Context) {
  const found = await rows<ReservationRow>(
    ctx.db
      .prepare(
        `SELECT * FROM reservations WHERE day = ? AND status IN ('pending', 'confirmed')
         ORDER BY arrived_at IS NULL, start_minute, id LIMIT 100`,
      )
      .bind(todayInKolkata(ctx.now)),
  );
  return found.map((row) => staffBooking(ctx, row));
}

export const hasOpenVisit = (tableColumn: string) =>
  `EXISTS (SELECT 1 FROM visits WHERE status = 'open' AND left_at IS NULL AND CAST(table_number AS TEXT) = ${tableColumn})`;

const knownTable = (policy: BookingPolicy, id: string) => {
  const table = policy.tables.find((entry) => entry.id === id);
  if (!table) throw new AppError(404, "not_found", "That table is not in the booking settings.");
  return table;
};

/** Gives a booking another table at the same time. The old table is released only if the new one is claimed. */
export async function assignTable(ctx: Context, actor: string, input: Input) {
  const id = text(input, "id", { min: 1, max: 40, label: "Booking reference" });
  const tableId = text(input, "table", { min: 1, max: 20, label: "Table" });
  const revision = integer(input, "revision", { min: 1, max: 1_000_000_000, label: "Booking version" });
  const row = await ctx.db.prepare("SELECT * FROM reservations WHERE id = ?").bind(id).first<ReservationRow>();
  if (!row) throw new AppError(404, "not_found", "That booking could not be found.");
  if (row.revision !== revision) throw new AppError(409, "booking_changed", "This booking changed in the meantime. Refresh and try again.");
  const { policy } = await loadPolicy(ctx);
  const table = knownTable(policy, tableId);
  if (!suitableTables(policy, row.guests).includes(table))
    throw new AppError(409, "table_too_small", `Table ${tableId} cannot seat ${row.guests} guests${table.active ? "" : " because it is not in use"}.`);
  const start = startsAt(row);
  if (start <= nowMinute(ctx) + row.buffer && nowMinute(ctx) < start + row.duration) {
    const busy = await ctx.db.prepare(`SELECT ${hasOpenVisit("?")} AS busy`).bind(tableId).first<{ busy: number }>();
    if (busy?.busy) throw new AppError(409, "table_in_use", `Guests are still dining at table ${tableId}.`);
  }
  await expireHolds(ctx);
  const moved = await rebook(ctx, row, { day: row.day, start: row.start_minute, tableId, duration: row.duration, buffer: row.buffer }, actor);
  if (!moved) throw new AppError(409, "table_in_use", `Table ${tableId} is already taken during that booking. Nothing was changed.`);
  return { table: tableId };
}

export async function closeTable(ctx: Context, actor: string, input: Input) {
  const { policy } = await loadPolicy(ctx);
  const table = knownTable(policy, text(input, "table", { min: 1, max: 20, label: "Table" }));
  const day = readDay(input, "day");
  const start = integer(input, "start", { min: 0, max: 1439, label: "Closure start" });
  const end = integer(input, "end", { min: 1, max: 1440, label: "Closure end" });
  const reason = text(input, "reason", { max: 100, label: "Reason" });
  if (end <= start) throw new AppError(400, "invalid_input", "A closure must end after it starts.");
  if (kolkataEpochMinute(day, end) <= nowMinute(ctx)) throw new AppError(400, "past_date", "Choose a time that has not passed.");
  await expireHolds(ctx);
  const id = newId();
  try {
    await ctx.db.batch([
      ctx.db
        .prepare(
          `INSERT INTO table_closures (id, table_id, day, start_minute, end_minute, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, table.id, day, start, end, reason, actor, ctx.now),
      record(ctx, actor, "tableClose", id, table.id),
      claim(ctx, table.id, cellsBetween(kolkataEpochMinute(day, start), kolkataEpochMinute(day, end)), "closure", id, "1 = 1"),
    ]);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    throw new AppError(409, "table_in_use", `Table ${table.id} has a booking or a hold in that time. Move it first.`);
  }
  return { id };
}

export async function reopenTable(ctx: Context, actor: string, input: Input) {
  const id = text(input, "id", { min: 1, max: 64, label: "Closure" });
  const [lifted] = await ctx.db.batch([
    ctx.db.prepare("UPDATE table_closures SET lifted_at = ? WHERE id = ? AND lifted_at IS NULL").bind(ctx.now, id),
    record(ctx, actor, "tableReopen", id),
    release(ctx, id),
  ]);
  if (lifted!.meta.changes !== 1) throw new AppError(404, "not_found", "That closure has already been removed.");
  return { reopened: true };
}

export const currentClosures = (ctx: Context) =>
  rows<TableClosure>(
    ctx.db
      .prepare(
        `SELECT id, table_id AS "table", day, start_minute AS start, end_minute AS "end", reason FROM table_closures
         WHERE lifted_at IS NULL AND day >= ? ORDER BY day, start_minute LIMIT 200`,
      )
      .bind(todayInKolkata(ctx.now)),
  );
