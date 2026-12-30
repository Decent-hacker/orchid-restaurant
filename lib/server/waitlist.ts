import { HOLD_MINUTES, type StaffWait, WAITLIST_CLOSED, type WaitEntry, type WaitStatus } from "../shared/operations";
import { record } from "./audit";
import { AppError, type Context, isUniqueViolation, rows } from "./context";
import { newId, sha256 } from "./crypto";
import { type Input, integer, phone, text } from "./input";
import { formsOpen, requireHuman } from "./integrations";
import { limit, limitReads } from "./limits";
import { cellsBetween, claim, expireHolds, release, suitableTables, takenCells } from "./occupancy";
import { loadPolicy } from "./reservations";

interface WaitRow {
  id: string;
  name: string;
  phone: string;
  guests: number;
  seating: string;
  status: WaitStatus;
  table_id: string | null;
  offer_expires_at: number | null;
  joined_at: number;
  revision: number;
  ahead: number;
}

const SELECT = `
  SELECT w.*, CASE WHEN w.status = 'waiting' THEN
    (SELECT COUNT(*) FROM waitlist o WHERE o.status = 'waiting' AND (o.joined_at < w.joined_at OR (o.joined_at = w.joined_at AND o.id < w.id)))
  ELSE 0 END AS ahead FROM waitlist w`;

const entry = (row: WaitRow): WaitEntry => ({
  name: row.name,
  guests: row.guests,
  status: row.status,
  ahead: row.ahead,
  table: row.table_id,
  offerExpiresAt: row.status === "offered" ? row.offer_expires_at : null,
});

/** Far more than a restaurant this size seats in an evening, and few enough for staff to see every one of them. */
const MOST_WAITING = 60;
const HAS_ROOM = `(SELECT COUNT(*) FROM waitlist WHERE status IN ('waiting', 'offered')) < ${MOST_WAITING}`;
const listFull = () => new AppError(409, "waitlist_full", "The waitlist is full right now. Please speak to the team.");

const hash = (input: Input) => sha256(`waitlist:${text(input, "key", { min: 16, max: 80, label: "Private link" })}`);

/**
 * The private link is the only way in. Names and phone numbers are never searchable from outside. Everybody in the
 * room shares one address, so only wrong links count against it. A right one has an allowance of its own.
 */
async function findParty(ctx: Context, input: Input) {
  const keyHash = await hash(input);
  await expireHolds(ctx);
  const row = await ctx.db.prepare(`${SELECT} WHERE w.key_hash = ?`).bind(keyHash).first<WaitRow>();
  if (!row) {
    await limit(ctx, `waitlist-link:${ctx.network}`, 60, 600);
    throw new AppError(404, "link_not_valid", "This waitlist link is not valid. Please ask the team.");
  }
  limitReads(ctx, `waitlist:${row.id}`, 60);
  return row;
}

export async function joinWaitlist(ctx: Context, input: Input) {
  const keyHash = await hash(input);
  const joined = () => ctx.db.prepare("SELECT 1 AS found FROM waitlist WHERE key_hash = ?").bind(keyHash).first();
  if (!(await joined())) {
    if (!formsOpen(ctx.settings)) throw new AppError(409, "waitlist_closed", WAITLIST_CLOSED);
    const name = text(input, "name", { min: 1, max: 100, label: "Name" });
    const guests = integer(input, "guests", { min: 1, max: 100, label: "Guests" });
    const number = phone(input);
    const seating = text(input, "seating", { max: 60, label: "Seating request" });
    const { policy } = await loadPolicy(ctx);
    if (!suitableTables(policy, guests).length)
      throw new AppError(409, "party_too_large", "No single table seats a party of this size. Please speak to the team.");
    // A program must not use up what the guests on the same Wi-Fi may still do, so it is turned away before counting.
    await requireHuman(ctx, input.challengeToken, "waitlist");
    await limit(ctx, `waitlist-join:${ctx.network}`, 40, 3600);
    await expireHolds(ctx);
    await ctx.db
      .prepare(
        `INSERT INTO waitlist (id, key_hash, name, phone, guests, seating, status, joined_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, 'waiting', ?, ? WHERE ${HAS_ROOM} ON CONFLICT (key_hash) DO NOTHING`,
      )
      .bind(newId(), keyHash, name, number, guests, seating, ctx.now, ctx.now)
      .run();
    if (!(await joined())) throw listFull();
  }
  return { entry: entry(await findParty(ctx, input)) };
}

export const waitlistStatus = async (ctx: Context, input: Input) => ({ entry: entry(await findParty(ctx, input)) });

const changed = () => new AppError(409, "waitlist_changed", "This party changed in the meantime. Refresh and try again.");

/** Moves a party on, but only from the state and revision the caller saw. `actor` is set when staff did it. */
async function advance(ctx: Context, row: WaitRow, from: WaitStatus[], to: WaitStatus, options: { rejoinedAt?: number; actor?: string } = {}) {
  if (!from.includes(row.status)) throw new AppError(409, "not_allowed", `This party is ${row.status}.`);
  const statements = [
    ctx.db
      .prepare(
        `UPDATE waitlist SET status = ?, joined_at = ?, table_id = CASE WHEN ? = 'waiting' THEN NULL ELSE table_id END,
           revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`,
      )
      .bind(to, options.rejoinedAt ?? row.joined_at, to, ctx.now, row.id, row.revision),
    ...(options.actor ? [record(ctx, options.actor, "waitlistUpdate", row.id, to)] : []),
  ];
  if (to !== "seated")
    statements.push(release(ctx, row.id, "EXISTS (SELECT 1 FROM waitlist WHERE id = ? AND revision = ?)", row.id, row.revision + 1));
  const [updated] = await ctx.db.batch(statements);
  if (updated!.meta.changes !== 1) throw changed();
}

export async function leaveWaitlist(ctx: Context, input: Input) {
  const row = await findParty(ctx, input);
  if (row.status !== "left") await advance(ctx, row, ["waiting", "offered", "expired"], "left");
  return { entry: entry(await findParty(ctx, input)) };
}

/** After a missed offer the party goes to the end of the list. */
export async function rejoinWaitlist(ctx: Context, input: Input) {
  const row = await findParty(ctx, input);
  if (row.status !== "waiting") {
    if (!(await ctx.db.prepare(`SELECT 1 AS room WHERE ${HAS_ROOM}`).first())) throw listFull();
    await advance(ctx, row, ["expired", "left"], "waiting", { rejoinedAt: ctx.now });
  }
  return { entry: entry(await findParty(ctx, input)) };
}

async function staffParty(ctx: Context, input: Input) {
  await expireHolds(ctx);
  const id = text(input, "id", { min: 1, max: 64, label: "Party" });
  const revision = integer(input, "revision", { min: 1, max: 1_000_000_000, label: "Party version" });
  const row = await ctx.db.prepare(`${SELECT} WHERE w.id = ?`).bind(id).first<WaitRow>();
  if (!row) throw new AppError(404, "not_found", "That party could not be found.");
  if (row.revision !== revision) throw changed();
  return row;
}

/**
 * Holds a table for one party. The hold covers a whole visit, so a table with a booking coming up is never
 * offered, and no booking or other party can claim it while the offer stands.
 */
export async function offerTable(ctx: Context, actor: string, input: Input) {
  const row = await staffParty(ctx, input);
  if (row.status !== "waiting" && row.status !== "expired") throw new AppError(409, "not_allowed", `This party is ${row.status}.`);
  const { policy } = await loadPolicy(ctx);
  const wanted = text(input, "table", { max: 20, label: "Table" });
  const fitting = suitableTables(policy, row.guests).filter((table) => !wanted || table.id === wanted);
  if (!fitting.length) throw new AppError(409, "table_too_small", `Table ${wanted} cannot seat ${row.guests} guests.`);
  const now = ctx.now / 60_000;
  const cells = cellsBetween(now, now + policy.duration + policy.buffer);
  const [taken, dining] = await Promise.all([
    takenCells(ctx, cells[0]!, cells.at(-1)!),
    rows<{ id: string }>(ctx.db.prepare("SELECT DISTINCT CAST(table_number AS TEXT) AS id FROM visits WHERE status = 'open' AND left_at IS NULL")),
  ]);
  for (const table of fitting) {
    if (dining.some((visit) => visit.id === table.id) || cells.some((cell) => taken.get(table.id)?.has(cell))) continue;
    try {
      const [offered] = await ctx.db.batch([
        ctx.db
          .prepare(
            `UPDATE waitlist SET status = 'offered', table_id = ?, offer_expires_at = ?, revision = revision + 1, updated_at = ?
             WHERE id = ? AND revision = ?`,
          )
          .bind(table.id, ctx.now + HOLD_MINUTES * 60_000, ctx.now, row.id, row.revision),
        record(ctx, actor, "waitlistOffer", row.id, table.id),
        claim(ctx, table.id, cells, "waitlist", row.id, "EXISTS (SELECT 1 FROM waitlist WHERE id = ? AND revision = ?)", row.id, row.revision + 1),
      ]);
      if (offered!.meta.changes !== 1) throw changed();
      return { table: table.id };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new AppError(409, "no_table", wanted ? `Table ${wanted} is not free for a full visit right now.` : "No fitting table is free for a full visit right now.");
}

const STEPS = { seated: ["offered"], completed: ["seated"], left: ["waiting", "offered", "expired"] } as const;

export async function updateParty(ctx: Context, actor: string, input: Input) {
  const row = await staffParty(ctx, input);
  const to = text(input, "status", { min: 1, max: 20, label: "Status" }) as keyof typeof STEPS;
  if (!Object.hasOwn(STEPS, to)) throw new AppError(400, "invalid_input", "Status is not valid.");
  await advance(ctx, row, [...STEPS[to]], to, { actor });
  return { status: to };
}

export async function staffWaitlist(ctx: Context): Promise<StaffWait[]> {
  await expireHolds(ctx);
  const found = await rows<WaitRow>(
    ctx.db
      .prepare(
        `${SELECT} WHERE w.status IN ('waiting', 'offered', 'seated') OR (w.status = 'expired' AND w.updated_at > ?)
         ORDER BY CASE w.status WHEN 'offered' THEN 0 WHEN 'waiting' THEN 1 WHEN 'expired' THEN 2 ELSE 3 END, w.joined_at LIMIT 100`,
      )
      .bind(ctx.now - 2 * 60 * 60_000),
  );
  return found.map((row) => ({
    ...entry(row),
    id: row.id,
    phone: row.phone,
    seating: row.seating,
    joinedAt: row.joined_at,
    revision: row.revision,
  }));
}
