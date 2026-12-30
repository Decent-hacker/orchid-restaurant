import type { JoinRequest, PartyMember, TableParty } from "../shared/types";
import { record } from "./audit";
import { AppError, type Context, isUniqueViolation, rows } from "./context";
import { newId, newToken, sha256 } from "./crypto";
import { addMember, DAY, findInvite, type Guest, leaveEmptyVisit, requireGuest, wallet, type Who } from "./guests";
import { type Input, text } from "./input";
import { limit, limitReads } from "./limits";
import { CODES_PER_TABLE, DAY_SECONDS, knownDiner, NO_MORE_CODES, startPhoneCheck } from "./phone";
import { limitTable, readTable, requireTableCode } from "./tables";

const MINUTE = 60_000;
/** A table where nobody ordered is free again when no phone there has been heard from for this long. */
const ABANDONED = 15 * MINUTE;
const ASKING = 10 * MINUTE;

/** A code is sent only to somebody at a table: they hold its card's code or an invite from a guest there. */
export async function sendCodeAtTable(ctx: Context, input: Input) {
  const table = readTable(input);
  if (input.inviteCode) await findInvite(ctx, table, input);
  else await requireTableCode(ctx, table, input);
  await limitTable(ctx, table, "phone-codes", 40, 600);
  await limitTable(ctx, table, "phone-codes-day", CODES_PER_TABLE, DAY_SECONDS, NO_MORE_CODES);
  return startPhoneCheck(ctx, input);
}

/** A checked mobile number, or a team member who opens the table for a guest without one. */
async function identify(ctx: Context, input: Input, staff: string | null): Promise<Who> {
  const dinerId = await knownDiner(ctx, input);
  // A page that could not load the menu yet sends no name at all. This answer makes it ask for the name and number.
  if (input.name === undefined || (!dinerId && !staff))
    throw new AppError(403, "phone_check_needed", "Confirm your mobile number to take a seat.");
  return { name: text(input, "name", { min: 1, max: 40, label: "Your name" }), dinerId };
}

/** Gives a guest who is already on this bill their place back, for example on another phone. The newest phone wins. */
const restore = async (ctx: Context, visitId: string, who: Who, tokenHash: string, walletHash: string) =>
  who.dinerId !== null &&
  (
    await ctx.db
      .prepare(
        `UPDATE visit_members SET token_hash = ?, wallet_hash = ?, expires_at = ?, revoked_at = NULL, seen_at = ?
         WHERE visit_id = ? AND diner_id = ? AND EXISTS (SELECT 1 FROM visits WHERE id = visit_members.visit_id AND status = 'open')`,
      )
      .bind(tokenHash, walletHash, ctx.now + DAY, ctx.now, visitId, who.dinerId)
      .run()
  ).meta.changes === 1;

/** Opens the table's one bill with this guest as host. False when somebody else was a moment faster. */
async function openTable(ctx: Context, table: number, who: Who, tokenHash: string, walletHash: string, staff: string | null) {
  const visitId = newId();
  try {
    const [opened] = await ctx.db.batch([
      ctx.db
        .prepare(
          `INSERT INTO visits (id, table_number, created_at, shared)
           SELECT ?, ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM visits WHERE table_number = ? AND status = 'open' AND left_at IS NULL)`,
        )
        .bind(visitId, table, ctx.now, table),
      ...(staff && !who.dinerId ? [record(ctx, staff, "seatGuest", visitId, who.name)] : []),
      addMember(ctx, visitId, "host", tokenHash, walletHash, who),
    ]);
    return opened!.meta.changes === 1;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/** Closes a bill nobody ordered on once every phone there has gone quiet, so guests who left do not block the table. */
async function releaseAbandoned(ctx: Context, visitId: string) {
  const [closed] = await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE visits SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'
           AND NOT EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status <> 'cancelled')
           AND NOT EXISTS (SELECT 1 FROM visit_members WHERE visit_id = visits.id AND revoked_at IS NULL AND COALESCE(seen_at, created_at) > ?)`,
      )
      .bind(ctx.now, visitId, ctx.now - ABANDONED),
    ctx.db.prepare("UPDATE visit_members SET revoked_at = ? WHERE visit_id = ? AND revoked_at IS NULL AND changes() = 1").bind(ctx.now, visitId),
  ]);
  return closed!.meta.changes === 1;
}

/** Puts the guest in front of the host. The phone already holds its token, which works from the moment of a yes. */
async function askHost(ctx: Context, visitId: string, who: Who, tokenHash: string, walletHash: string) {
  await limit(ctx, `ask:${visitId}:${who.dinerId}`, 5, 600);
  const [, asked] = await ctx.db.batch([
    ctx.db.prepare("DELETE FROM join_requests WHERE visit_id = ? AND diner_id = ? AND status = 'waiting'").bind(visitId, who.dinerId),
    ctx.db
      .prepare(
        `INSERT INTO join_requests (id, visit_id, diner_id, name, token_hash, wallet_hash, created_at, expires_at)
         SELECT ?, id, ?, ?, ?, ?, ?, ? FROM visits WHERE id = ? AND status = 'open'`,
      )
      .bind(newId(), who.dinerId, who.name, tokenHash, walletHash, ctx.now, ctx.now + ASKING, visitId),
  ]);
  return asked!.meta.changes === 1;
}

/**
 * What a scan leads to. A free table opens with this guest as host. A guest who is already on the bill gets their
 * place back. Anybody else asks the host first, because a card that stays on the table proves nothing about the
 * people sitting there. `staff` is set when the browser belongs to a signed-in team member.
 */
export async function takeSeat(ctx: Context, input: Input, staff: string | null) {
  const table = readTable(input);
  const who = await identify(ctx, input, staff);
  await requireTableCode(ctx, table, input);
  await limitTable(ctx, table, "new-bills", 40, 600);
  const token = newToken();
  const tokenHash = await sha256(token);
  const reward = await wallet(input);
  const seat = { token, loyaltyToken: reward.token, table };
  let left = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const open = await ctx.db
      .prepare("SELECT id FROM visits WHERE table_number = ? AND status = 'open' AND left_at IS NULL ORDER BY created_at DESC, id LIMIT 1")
      .bind(table)
      .first<{ id: string }>();
    if (open && (await restore(ctx, open.id, who, tokenHash, reward.hash))) return { ...seat, restored: true };
    if (!left) {
      left = true;
      await leaveEmptyVisit(ctx);
      if (open) continue; // The bill just left may have been this table's own.
    }
    if (!open) {
      if (await openTable(ctx, table, who, tokenHash, reward.hash, staff)) return seat;
      continue;
    }
    if (await releaseAbandoned(ctx, open.id)) continue;
    if (!who.dinerId) {
      const [added] = await ctx.db.batch([
        addMember(ctx, open.id, "guest", tokenHash, reward.hash, who),
        record(ctx, staff!, "seatGuest", open.id, who.name),
      ]);
      if (added!.meta.changes === 1) return seat;
      continue;
    }
    if (await askHost(ctx, open.id, who, tokenHash, reward.hash)) return { ...seat, waiting: true };
  }
  throw new AppError(409, "table_busy", "Several guests are sitting down at once. Please try again.");
}

/** An invite is the host's yes given in advance, so it needs no second one. */
export async function joinByInvite(ctx: Context, input: Input, staff: string | null) {
  const table = readTable(input);
  const who = await identify(ctx, input, staff);
  const { visitId, refused } = await findInvite(ctx, table, input);
  const token = newToken();
  const tokenHash = await sha256(token);
  const reward = await wallet(input);
  const seat = { token, loyaltyToken: reward.token, table };
  if (await restore(ctx, visitId, who, tokenHash, reward.hash)) return { ...seat, restored: true };
  await leaveEmptyVisit(ctx);
  try {
    if ((await addMember(ctx, visitId, "guest", tokenHash, reward.hash, who).run()).meta.changes === 1) return seat;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    if (await restore(ctx, visitId, who, tokenHash, reward.hash)) return { ...seat, restored: true };
  }
  throw refused;
}

/** What a waiting phone asks every few seconds. */
export async function joinStatus(ctx: Context): Promise<{ status: "waiting" | "accepted" | "declined" | "ended" }> {
  if (!ctx.bearer || ctx.bearer.length > 100) return { status: "ended" };
  const tokenHash = await sha256(ctx.bearer);
  limitReads(ctx, `joining:${tokenHash}`, 60);
  const row = await ctx.db
    .prepare(
      `SELECT r.status, r.expires_at, v.status AS visit FROM join_requests r JOIN visits v ON v.id = r.visit_id WHERE r.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<{ status: "waiting" | "accepted" | "declined"; expires_at: number; visit: string }>();
  if (!row) return { status: "ended" };
  if (row.status !== "waiting") return { status: row.status };
  return { status: row.visit === "open" && row.expires_at > ctx.now ? "waiting" : "ended" };
}

/** The guest stopped waiting, so nobody is asked about them any more. A yes that came a moment earlier is given back. */
export async function stopJoining(ctx: Context) {
  if (!ctx.bearer || ctx.bearer.length > 100) return { stopped: true };
  const tokenHash = await sha256(ctx.bearer);
  const stopped = await ctx.db
    .prepare("UPDATE join_requests SET expires_at = ? WHERE token_hash = ? AND status = 'waiting'")
    .bind(ctx.now, tokenHash)
    .run();
  if (stopped.meta.changes !== 1 && (await joinStatus(ctx)).status === "accepted") await leaveEmptyVisit(ctx);
  return { stopped: true };
}

/** Says yes or no once. `visitId` limits a host to their own table. Staff may answer for any table. */
async function decide(ctx: Context, input: Input, by: string, visitId: string | null) {
  const id = text(input, "id", { min: 1, max: 64, label: "Request" });
  if (typeof input.accept !== "boolean") throw new AppError(400, "invalid_input", "Choose yes or no.");
  const status = input.accept ? "accepted" : "declined";
  const statements = [
    ctx.db
      .prepare(
        `UPDATE join_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'waiting' AND expires_at > ?
           AND visit_id = COALESCE(?, visit_id) AND EXISTS (SELECT 1 FROM visits WHERE id = join_requests.visit_id AND status = 'open')`,
      )
      .bind(status, ctx.now, by, id, ctx.now, visitId),
  ];
  if (input.accept)
    statements.push(
      ctx.db
        .prepare(
          `INSERT INTO visit_members (id, visit_id, role, token_hash, wallet_hash, name, diner_id, created_at, expires_at, seen_at)
           SELECT ?, visit_id, 'guest', token_hash, wallet_hash, name, diner_id, ?, ?, ? FROM join_requests WHERE id = ? AND changes() = 1
           ON CONFLICT (visit_id, diner_id) WHERE diner_id IS NOT NULL
           DO UPDATE SET token_hash = excluded.token_hash, wallet_hash = excluded.wallet_hash, expires_at = excluded.expires_at, revoked_at = NULL, seen_at = excluded.seen_at`,
        )
        .bind(newId(), ctx.now, ctx.now + DAY, ctx.now, id),
    );
  if (visitId === null) statements.push(record(ctx, by, input.accept ? "joinAccept" : "joinDecline", id));
  const [decided] = await ctx.db.batch(statements);
  if (decided!.meta.changes === 1) return { status };
  const row = await ctx.db
    .prepare("SELECT status FROM join_requests WHERE id = ? AND visit_id = COALESCE(?, visit_id)")
    .bind(id, visitId)
    .first<{ status: string }>();
  if (!row) throw new AppError(404, "not_found", "That request could not be found.");
  if (row.status === status) return { status };
  throw new AppError(409, "join_changed", "This guest is no longer waiting. They can scan the table again.");
}

function requireHost(guest: Guest) {
  if (guest.role !== "host") throw new AppError(403, "host_only", "Only the guest who opened this table can do that.");
}

export async function answerJoin(ctx: Context, input: Input) {
  const guest = await requireGuest(ctx);
  requireHost(guest);
  return decide(ctx, input, `member:${guest.memberId}`, guest.visit.id);
}
export const staffAnswerJoin = (ctx: Context, actor: string, input: Input) => decide(ctx, input, actor, null);

/** For a host who left early or whose phone died. Staff hand the table to somebody who is still there. */
export async function makeHost(ctx: Context, actor: string, input: Input) {
  const memberId = text(input, "memberId", { min: 1, max: 64, label: "Guest" });
  const find = () =>
    ctx.db
      .prepare(
        `SELECT m.visit_id, m.role, m.name FROM visit_members m JOIN visits v ON v.id = m.visit_id
         WHERE m.id = ? AND m.revoked_at IS NULL AND v.status = 'open'`,
      )
      .bind(memberId)
      .first<{ visit_id: string; role: string; name: string }>();
  const member = await find();
  if (!member) throw new AppError(404, "not_found", "That guest is no longer at an open table.");
  if (member.role === "host") return { host: true };
  await ctx.db.batch([
    ctx.db.prepare("UPDATE visit_members SET role = 'guest' WHERE visit_id = ? AND role = 'host'").bind(member.visit_id),
    ctx.db.prepare("UPDATE visit_members SET role = 'host' WHERE id = ?").bind(memberId),
    record(ctx, actor, "makeHost", member.visit_id, member.name),
  ]);
  return { host: true };
}

export interface MemberRow {
  id: string;
  visit_id: string;
  name: string;
  role: "host" | "guest";
  phone_end: string | null;
  here: number;
}

/** Everybody who was ever on these bills, so an order keeps its name after its guest has left. */
export const loadMembers = (ctx: Context, visitIds: string[]) =>
  rows<MemberRow>(
    ctx.db
      .prepare(
        `SELECT m.id, m.visit_id, m.name, m.role, SUBSTR(d.phone, -4) AS phone_end, m.revoked_at IS NULL AS here
         FROM visit_members m LEFT JOIN diners d ON d.id = m.diner_id
         WHERE m.visit_id IN (SELECT value FROM json_each(?)) ORDER BY m.visit_id, m.created_at, m.id`,
      )
      .bind(JSON.stringify(visitIds)),
  );

/** Names to show. Two guests called Rahul at one table become Rahul and Rahul (2). */
export function displayNames(members: MemberRow[]) {
  const seen = new Map<string, number>();
  return new Map(
    members.map((member) => {
      const name = member.name || (member.role === "host" ? "Host" : "Guest");
      const key = `${member.visit_id}:${name.toLowerCase()}`;
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      return [member.id, count > 1 ? `${name} (${count})` : name];
    }),
  );
}
export const publicMembers = (members: MemberRow[], names: Map<string, string>): PartyMember[] =>
  members.filter((member) => member.here).map(({ id, role, phone_end }) => ({ id, name: names.get(id)!, role, phoneEnd: phone_end }));

/** Guests waiting for a yes, at one table or at all of them. Only the last four digits of a number leave the database. */
export const waitingToJoin = (ctx: Context, visitId: string | null) =>
  rows<JoinRequest>(
    ctx.db
      .prepare(
        `SELECT r.id, r.name, SUBSTR(d.phone, -4) AS phoneEnd, r.created_at AS createdAt, v.table_number AS tableNumber
         FROM join_requests r JOIN visits v ON v.id = r.visit_id JOIN diners d ON d.id = r.diner_id
         WHERE r.status = 'waiting' AND r.expires_at > ? AND v.status = 'open' AND r.visit_id = COALESCE(?, r.visit_id)
         ORDER BY r.created_at, r.id LIMIT 40`,
      )
      .bind(ctx.now, visitId),
  );

/** The table as this guest may see it. Only the host learns who else is there and who is waiting. */
export async function partyState(ctx: Context, guest: Guest): Promise<{ party: TableParty; names: Map<string, string> }> {
  const host = guest.role === "host";
  const [members, waiting] = await Promise.all([loadMembers(ctx, [guest.visit.id]), host ? waitingToJoin(ctx, guest.visit.id) : []]);
  const names = displayNames(members);
  const here = publicMembers(members, names);
  return {
    names,
    party: { me: names.get(guest.memberId) ?? "", count: here.length, members: host ? here.map((member) => ({ ...member, phoneEnd: null })) : [], waiting },
  };
}
