import { type BookingPolicy, kolkataEpochMinute } from "../shared/booking";
import { type Context, rows, type Statement } from "./context";

/** One ledger for every use of a table: bookings, table closures and waitlist holds. */
export const CELL = 5;
export type Owner = "reservation" | "closure" | "waitlist";

/** The five-minute cells from one epoch minute up to, but not including, another. */
export function cellsBetween(from: number, to: number) {
  const first = Math.floor(from / CELL);
  return Array.from({ length: Math.ceil(to / CELL) - first }, (_, index) => first + index);
}

export const visitCells = (day: string, start: number, duration: number, buffer: number) =>
  cellsBetween(kolkataEpochMinute(day, start), kolkataEpochMinute(day, start) + duration + buffer);

/** Claims cells. A cell already taken breaks the primary key and undoes the whole batch. */
export const claim = (ctx: Context, tableId: string, cells: number[], owner: Owner, ownerId: string, guard: string, ...values: unknown[]): Statement =>
  ctx.db
    .prepare(`INSERT INTO table_occupancy (table_id, cell, owner_type, owner_id) SELECT ?, value, ?, ? FROM json_each(?) WHERE ${guard}`)
    .bind(tableId, owner, ownerId, JSON.stringify(cells), ...values);

export const release = (ctx: Context, ownerId: string, guard = "1 = 1", ...values: unknown[]): Statement =>
  ctx.db.prepare(`DELETE FROM table_occupancy WHERE owner_id = ? AND ${guard}`).bind(ownerId, ...values);

/** Nobody waits this long for a table. Parties that were never marked as seated or gone would fill the list day by day. */
const LONGEST_WAIT = 12 * 60 * 60_000;

/** Lets go of waitlist offers whose time is up, and of yesterday's parties. Runs before anything looks at or claims a table. */
export async function expireHolds(ctx: Context) {
  const due = "status = 'offered' AND offer_expires_at <= ?";
  const gone = "status = 'waiting' AND joined_at <= ?";
  const yesterday = ctx.now - LONGEST_WAIT;
  if (!(await ctx.db.prepare(`SELECT 1 AS due FROM waitlist WHERE (${due}) OR (${gone}) LIMIT 1`).bind(ctx.now, yesterday).first())) return;
  await ctx.db.batch([
    ctx.db.prepare(`DELETE FROM table_occupancy WHERE owner_type = 'waitlist' AND owner_id IN (SELECT id FROM waitlist WHERE ${due})`).bind(ctx.now),
    ctx.db.prepare(`UPDATE waitlist SET status = 'expired', revision = revision + 1, updated_at = ? WHERE ${due}`).bind(ctx.now, ctx.now),
    ctx.db.prepare(`UPDATE waitlist SET status = 'left', revision = revision + 1, updated_at = ? WHERE ${gone}`).bind(ctx.now, yesterday),
  ]);
}

/** Which cells are taken, by table, ignoring one owner so a booking can move over itself. */
export async function takenCells(ctx: Context, first: number, last: number, ignoreOwner = "") {
  await expireHolds(ctx);
  const taken = new Map<string, Set<number>>();
  for (const row of await rows<{ table_id: string; cell: number }>(
    ctx.db.prepare("SELECT table_id, cell FROM table_occupancy WHERE cell BETWEEN ? AND ? AND owner_id <> ?").bind(first, last, ignoreOwner),
  )) {
    if (!taken.has(row.table_id)) taken.set(row.table_id, new Set());
    taken.get(row.table_id)!.add(row.cell);
  }
  return taken;
}

/** Active tables that seat the whole party, smallest first. Two small tables never add up to one large one. */
export const suitableTables = (policy: BookingPolicy, guests: number) =>
  policy.tables
    .filter((table) => table.active && table.seats >= guests)
    .sort((a, b) => a.seats - b.seats || a.id.localeCompare(b.id, "en", { numeric: true }));
