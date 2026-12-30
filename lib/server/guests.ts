import { AppError, type Context } from "./context";
import { newCode, newId, newToken, sha256 } from "./crypto";
import { isOn } from "./features";
import { type Input, integer, text } from "./input";
import { limit, limitReads } from "./limits";
import { limitTable, readTable, requireTableCode } from "./tables";

export const DAY = 24 * 60 * 60 * 1000;

export interface Visit {
  id: string;
  table_number: number;
  status: "open" | "paid" | "closed";
  payment_requested: number;
  payment_method: "cash" | "razorpay" | "split" | null;
  tip_paise: number;
  tax_paise: number;
  split_count: number;
  /** 1 when the bill was opened as the table's only one, for several named guests. */
  shared: number;
  /** Set when the guests left without paying. The bill stays open, but the table is free. */
  left_at: number | null;
  created_at: number;
  paid_at: number | null;
}
export interface Guest {
  memberId: string;
  role: "host" | "guest";
  walletHash: string;
  visit: Visit;
}
/** Who a phone belongs to. Both are empty for a bill opened without shared tables. */
export interface Who {
  name: string;
  dinerId: string | null;
}

/** Finds the one visit this phone may act on. Every guest read and change starts here. */
export async function requireGuest(ctx: Context): Promise<Guest> {
  const refused = new AppError(401, "visit_required", "Your table session has ended. Choose your table to continue.");
  if (!ctx.bearer || ctx.bearer.length > 100) throw refused;
  const row = await ctx.db
    .prepare(
      `SELECT m.id AS member_id, m.role, m.wallet_hash, m.seen_at, v.* FROM visit_members m JOIN visits v ON v.id = m.visit_id
       WHERE m.token_hash = ? AND m.revoked_at IS NULL AND m.expires_at > ? AND v.status <> 'closed'`,
    )
    .bind(await sha256(ctx.bearer), ctx.now)
    .first<Visit & { member_id: string; role: "host" | "guest"; wallet_hash: string; seen_at: number | null }>();
  if (!row) throw refused;
  limitReads(ctx, `member:${row.member_id}`, 240);
  // Once a minute at most, so a table is known to be in use without a write for every refresh.
  if (isOn(ctx, "sharedtable") && (row.seen_at ?? 0) < ctx.now - 60_000)
    await ctx.db.prepare("UPDATE visit_members SET seen_at = ? WHERE id = ?").bind(ctx.now, row.member_id).run();
  return { memberId: row.member_id, role: row.role, walletHash: row.wallet_hash, visit: row };
}

export function requireOpen(visit: Visit) {
  if (visit.status !== "open")
    throw new AppError(409, "visit_settled", "This bill is settled. Start a new visit to order again.");
}

/** Keeps the wallet a phone already has, or gives it a new one. */
export async function wallet(input: Input) {
  const known = input.loyaltyToken;
  const token = typeof known === "string" && /^[A-Za-z0-9_-]{43}$/.test(known) ? known : newToken();
  return { token, hash: await sha256(`wallet:${token}`) };
}

export const addMember = (ctx: Context, visitId: string, role: "host" | "guest", tokenHash: string, walletHash: string, who?: Who) =>
  ctx.db
    .prepare(
      `INSERT INTO visit_members (id, visit_id, role, token_hash, wallet_hash, name, diner_id, created_at, expires_at, seen_at)
       SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ? FROM visits WHERE id = ? AND status = 'open'`,
    )
    .bind(newId(), role, tokenHash, walletHash, who?.name ?? "", who?.dinerId ?? null, ctx.now, ctx.now + DAY, ctx.now, visitId);

/**
 * A visit nobody ordered on is closed when its only guest moves on, so the table does not look busy. If others
 * stay, the guest who has been there longest becomes the host.
 */
export async function leaveEmptyVisit(ctx: Context) {
  if (!ctx.bearer) return;
  const guest = await requireGuest(ctx).catch(() => null);
  if (!guest || guest.visit.status !== "open") return;
  await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE visits SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'
           AND NOT EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status <> 'cancelled')
           AND (SELECT COUNT(*) FROM visit_members WHERE visit_id = visits.id AND revoked_at IS NULL) = 1`,
      )
      .bind(ctx.now, guest.visit.id),
    ctx.db.prepare("UPDATE visit_members SET revoked_at = ? WHERE id = ?").bind(ctx.now, guest.memberId),
    ...(guest.role === "host"
      ? [
          ctx.db
            .prepare(
              `UPDATE visit_members SET role = 'guest' WHERE id = ?1
                 AND EXISTS (SELECT 1 FROM visit_members WHERE visit_id = ?2 AND id <> ?1 AND revoked_at IS NULL)`,
            )
            .bind(guest.memberId, guest.visit.id),
          ctx.db
            .prepare(
              `UPDATE visit_members SET role = 'host' WHERE changes() = 1
                 AND id = (SELECT id FROM visit_members WHERE visit_id = ? AND revoked_at IS NULL ORDER BY created_at, id LIMIT 1)`,
            )
            .bind(guest.visit.id),
        ]
      : []),
  ]);
}

export async function startVisit(ctx: Context, input: Input) {
  const table = readTable(input);
  await requireTableCode(ctx, table, input);
  await limitTable(ctx, table, "new-bills", 40, 600);
  const visitId = newId();
  const token = newToken();
  const reward = await wallet(input);
  await leaveEmptyVisit(ctx);
  await ctx.db.batch([
    ctx.db.prepare("INSERT INTO visits (id, table_number, created_at) VALUES (?, ?, ?)").bind(visitId, table, ctx.now),
    addMember(ctx, visitId, "host", await sha256(token), reward.hash),
  ]);
  return { token, loyaltyToken: reward.token, table };
}

/** Looks up an invite. `refused` is the one answer for a wrong table, an old code and a made-up code. */
export async function findInvite(ctx: Context, table: number, input: Input) {
  const code = text(input, "inviteCode", { min: 1, max: 10, label: "Invite code" }).toUpperCase();
  const invite = await ctx.db
    .prepare(
      `SELECT v.id FROM visit_invites i JOIN visits v ON v.id = i.visit_id
       WHERE i.code_hash = ? AND i.expires_at > ? AND v.status = 'open' AND v.table_number = ?`,
    )
    .bind(await sha256(`invite:${code}`), ctx.now, table)
    .first<{ id: string }>();
  const refused = new AppError(
    404,
    "invite_not_valid",
    "That invite code is not valid for this table. Check the table number or ask for a new code.",
  );
  if (!invite) {
    await limit(ctx, `join:${ctx.network}`, 30, 600); // Wrong codes only, for the reason given in tables.ts.
    throw refused;
  }
  return { visitId: invite.id, refused };
}

/** An invite comes from a guest who is already seated, so it takes the place of the table's own code. */
export async function joinVisit(ctx: Context, input: Input) {
  const table = readTable(input);
  const { visitId, refused } = await findInvite(ctx, table, input);
  const token = newToken();
  const reward = await wallet(input);
  await leaveEmptyVisit(ctx);
  const added = await addMember(ctx, visitId, "guest", await sha256(token), reward.hash).run();
  if (added.meta.changes !== 1) throw refused;
  return { token, loyaltyToken: reward.token, table };
}

/**
 * Creates or replaces the visit's one invite. Phones that already joined keep their access. At a shared table an
 * invite takes the place of the host's yes, so only the host makes one and it lasts half an hour.
 */
export async function createInvite(ctx: Context) {
  const guest = await requireGuest(ctx);
  requireOpen(guest.visit);
  const shared = isOn(ctx, "sharedtable");
  if (shared && guest.role !== "host")
    throw new AppError(403, "host_only", "Only the guest who opened this table can invite others.");
  await limit(ctx, `invite:${guest.visit.id}`, 10, 600);
  const code = newCode(8);
  await ctx.db
    .prepare(
      `INSERT INTO visit_invites (visit_id, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (visit_id) DO UPDATE SET code_hash = excluded.code_hash, created_at = excluded.created_at, expires_at = excluded.expires_at`,
    )
    .bind(guest.visit.id, await sha256(`invite:${code}`), ctx.now, ctx.now + (shared ? 30 * 60_000 : DAY))
    .run();
  return { code };
}

const REQUEST_KINDS = ["waiter", "water", "napkins", "bill"] as const;

export async function requestService(ctx: Context, input: Input, extraKinds: readonly string[] = []) {
  const guest = await requireGuest(ctx);
  requireOpen(guest.visit);
  const kind = text(input, "kind", { min: 1, max: 20, label: "Request" });
  if (![...REQUEST_KINDS, ...extraKinds].includes(kind))
    throw new AppError(400, "invalid_input", "That request is not available.");
  await limit(ctx, `request:${guest.visit.id}`, 30, 600);
  const note = text(input, "note", { max: 200, label: "Request details", lines: true });
  await ctx.db
    .prepare(
      `INSERT INTO service_requests (id, visit_id, kind, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (visit_id, kind) WHERE status = 'open' DO NOTHING`,
    )
    .bind(newId(), guest.visit.id, kind, ctx.now)
    .run();
  const request = await ctx.db
    .prepare("SELECT id, kind, status, created_at AS createdAt FROM service_requests WHERE visit_id = ? AND kind = ? AND status = 'open'")
    .bind(guest.visit.id, kind)
    .first<{ id: string }>();
  // Two guests may ask at the same moment. The second request is added to the first instead of taking its place.
  if (note && request)
    await ctx.db
      .prepare(
        `UPDATE service_requests SET note = CASE WHEN note = '' THEN ?1 WHEN INSTR(note, ?1) > 0 THEN note ELSE SUBSTR(note || ' / ' || ?1, 1, 200) END
         WHERE id = ?2`,
      )
      .bind(note, request.id)
      .run();
  return { request };
}

export async function saveReview(ctx: Context, input: Input) {
  const guest = await requireGuest(ctx);
  if (guest.visit.status !== "paid")
    throw new AppError(409, "bill_unpaid", "You can share feedback once your bill is settled.");
  const rating = integer(input, "rating", { min: 1, max: 5, label: "Rating" });
  const comment = text(input, "comment", { max: 1000, label: "Feedback", lines: true });
  await ctx.db
    .prepare(
      `INSERT INTO reviews (visit_id, member_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (visit_id, member_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment`,
    )
    .bind(guest.visit.id, guest.memberId, rating, comment, ctx.now)
    .run();
  return { saved: true };
}
