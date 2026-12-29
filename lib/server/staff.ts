import type { StaffRequest, StaffState } from "../shared/types";
import { AppError, type Context, rows } from "./context";
import { hmac, newToken, sameSecret } from "./crypto";
import { publicShare, reusedReferences, type ShareRow } from "./billing";
import type { Visit } from "./guests";
import { isOn } from "./features";
import { type Input, text } from "./input";
import { forgive, limit } from "./limits";
import { record } from "./audit";
import { loadLines, type OrderRow, publicLine } from "./orders";
import { displayNames, loadMembers, publicMembers } from "./party";
import { paymentReviews } from "./payments";
import { isProduction } from "./security";
import { memberByKey } from "./team";

const SESSION = 8 * 60 * 60 * 1000;
const DEVICE = 180 * 24 * 60 * 60;
const cookieName = (ctx: Context) => (ctx.secure ? "__Host-orchid_staff" : "orchid_staff_dev");
const deviceName = (ctx: Context) => (ctx.secure ? "__Host-orchid_device" : "orchid_device_dev");
const cookie = (ctx: Context, name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${ctx.secure ? "; Secure" : ""}`;

/** The key signs sessions too, so changing it signs everyone out. A key that is short or repetitive is refused. */
function secrets(ctx: Context) {
  const key = ctx.settings.STAFF_ACCESS_KEY;
  if (!key || key.length < (isProduction(ctx.settings) ? 24 : 16) || new Set(key).size < 10)
    throw new AppError(503, "staff_not_configured", "Staff access has not been set up on this installation.");
  return { key, signing: `${ctx.settings.STAFF_SESSION_SECRET ?? ""}:${key}` };
}

/** The mark left by an earlier sign-in on this browser, or null. */
async function knownDevice(ctx: Context, signing: string) {
  const [id, signature] = (ctx.cookies.get(deviceName(ctx)) ?? "").split(".");
  return id && signature && (await sameSecret(await hmac(signing, `device:${id}`), signature)) ? id : null;
}

/**
 * Guests and staff share the restaurant's one public address, so wrong keys from a guest's phone must not lock
 * the staff tablets out. A browser that has signed in before keeps a mark and has its own allowance. The mark
 * opens nothing by itself, and signing in still needs the key.
 */
export async function signIn(ctx: Context, input: Input) {
  const { key, signing } = secrets(ctx);
  const known = await knownDevice(ctx, signing);
  const bucket = known ? `staff-device:${known}` : `staff-login:${ctx.network}`;
  await limit(ctx, bucket, 8, 900);
  const attempt = text(input, "key", { max: 200, min: 1, label: "Staff access key" });
  // The main key belongs to the owner. Everybody else signs in with their own, so the history can name them.
  const owner = await sameSecret(attempt, key);
  const member = owner ? null : await memberByKey(ctx, attempt);
  if (!owner && !member) throw new AppError(401, "staff_key_refused", "That staff access key is not correct.");
  await forgive(ctx, bucket, 900);
  const id = newToken();
  const device = known ?? newToken();
  const expires = ctx.now + SESSION;
  await ctx.db
    .prepare("INSERT INTO staff_sessions (id, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(id, member?.id ?? null, ctx.now, expires)
    .run();
  const value = `${id}.${expires}.${await hmac(signing, `${id}.${expires}`)}`;
  return {
    body: { signedIn: true },
    cookies: [
      cookie(ctx, cookieName(ctx), value, SESSION / 1000),
      cookie(ctx, deviceName(ctx), `${device}.${await hmac(signing, `device:${device}`)}`, DEVICE),
    ],
  };
}

export interface StaffMember {
  /** Recorded with every change. It names the person, or the one sign-in when the main key was used. */
  actor: string;
  sessionId: string;
  /** Null for the main key. */
  name: string | null;
  /** Signed in with the main key, which also manages the team. */
  owner: boolean;
}

/** Every staff read and change calls this. */
export async function requireStaff(ctx: Context): Promise<StaffMember> {
  const refused = new AppError(401, "staff_required", "Sign in with a staff access key to continue.");
  const { signing } = secrets(ctx);
  const [id, expires, signature] = (ctx.cookies.get(cookieName(ctx)) ?? "").split(".");
  if (!id || !expires || !signature || !(await sameSecret(await hmac(signing, `${id}.${expires}`), signature))) throw refused;
  if (!(Number(expires) > ctx.now)) throw refused;
  const session = await ctx.db
    .prepare(
      `SELECT s.member_id, m.name FROM staff_sessions s LEFT JOIN staff_members m ON m.id = s.member_id
       WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND m.removed_at IS NULL`,
    )
    .bind(id, ctx.now)
    .first<{ member_id: string | null; name: string | null }>();
  if (!session) throw refused;
  return {
    actor: `staff:${session.member_id ?? id.slice(0, 8)}`,
    sessionId: id,
    name: session.name,
    owner: session.member_id === null,
  };
}

/** The team member using this browser, or null. For pages that guests and staff both open. */
export const signedInStaff = (ctx: Context) =>
  requireStaff(ctx).then(
    (staff) => staff.actor,
    (error) => {
      if (error instanceof AppError) return null;
      throw error;
    },
  );

export function requireOwner(staff: StaffMember) {
  if (!staff.owner) throw new AppError(403, "owner_only", "Only the main staff key can manage the team.");
}

export async function signOut(ctx: Context) {
  const { sessionId } = await requireStaff(ctx);
  await ctx.db.prepare("UPDATE staff_sessions SET revoked_at = ? WHERE id = ?").bind(ctx.now, sessionId).run();
  return { body: { signedOut: true }, cookies: [cookie(ctx, cookieName(ctx), "", 0)] };
}

/** The whole service desk in one read: every open bill and the 50 most recent settled ones. */
export async function staffState(ctx: Context): Promise<Omit<StaffState, "operations" | "tableCodes" | "me">> {
  const visits = await rows<Visit>(
    ctx.db.prepare(
      `SELECT * FROM visits WHERE status = 'open'
       UNION ALL SELECT * FROM (SELECT * FROM visits WHERE status = 'paid' ORDER BY paid_at DESC LIMIT 50)`,
    ),
  );
  const ids = JSON.stringify(visits.map((visit) => visit.id));
  const inVisits = "visit_id IN (SELECT value FROM json_each(?))";
  const [members, orders, tickets, shares, requests, stats, reviews] = await Promise.all([
    isOn(ctx, "sharedtable") ? loadMembers(ctx, visits.map((visit) => visit.id)) : [],
    rows<OrderRow>(
      ctx.db
        .prepare(`SELECT o.*, v.table_number FROM orders o JOIN visits v ON v.id = o.visit_id WHERE o.${inVisits} ORDER BY o.created_at, o.id`)
        .bind(ids),
    ),
    rows<{ order_id: string; station: string; state: "cooking" | "ready" }>(
      ctx.db
        .prepare(`SELECT t.* FROM station_tickets t JOIN orders o ON o.id = t.order_id WHERE o.status = 'cooking' AND o.${inVisits}`)
        .bind(ids),
    ),
    rows<ShareRow>(ctx.db.prepare(`SELECT * FROM bill_shares WHERE ${inVisits} ORDER BY visit_id, position`).bind(ids)),
    rows<StaffRequest>(
      ctx.db.prepare(
        `SELECT r.id, r.kind, r.note, r.status, r.acknowledged_at AS acknowledgedAt, r.created_at AS createdAt, r.resolved_at AS resolvedAt, v.table_number AS tableNumber
         FROM service_requests r JOIN visits v ON v.id = r.visit_id WHERE r.status = 'open' ORDER BY r.created_at`,
      ),
    ),
    ctx.db
      .prepare(
        `SELECT (SELECT COUNT(DISTINCT table_number) FROM visits WHERE status = 'open' AND left_at IS NULL) AS activeTables,
                (SELECT COUNT(*) FROM orders o JOIN visits v ON v.id = o.visit_id WHERE o.status = 'submitted' AND v.status = 'open') AS pendingOrders,
                (SELECT COUNT(*) FROM service_requests WHERE status = 'open') AS openRequests,
                (SELECT COALESCE(SUM(amount_paise), 0) FROM settlements) AS revenue`,
      )
      .first<{ activeTables: number; pendingOrders: number; openRequests: number; revenue: number }>(),
    paymentReviews(ctx),
  ]);
  const lines = await loadLines(ctx, orders.map((order) => order.id));
  const reused = await reusedReferences(ctx, shares);
  const names = displayNames(members);
  return {
    orders: orders.map((order) => ({
      id: order.id,
      sessionId: order.visit_id,
      tableNumber: order.table_number,
      guestName: names.get(order.member_id) ?? "",
      status: order.status,
      total: order.total_paise / 100,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      estimatedReadyAt: order.estimated_ready_at,
      items: (lines.get(order.id) ?? []).map(publicLine),
      stationStates: Object.fromEntries(
        tickets.filter((ticket) => ticket.order_id === order.id).map((ticket) => [ticket.station, ticket.state]),
      ),
    })),
    requests,
    sessions: visits.map((visit) => ({
      id: visit.id,
      tableNumber: visit.table_number,
      status: visit.status as "open" | "paid",
      paymentRequested: visit.payment_requested === 1,
      paymentMethod: visit.payment_method,
      tip: visit.tip_paise / 100,
      tax: visit.tax_paise / 100,
      split: visit.split_count,
      createdAt: visit.created_at,
      paidAt: visit.paid_at,
      guestsLeft: visit.left_at !== null,
      party: publicMembers(members.filter((member) => member.visit_id === visit.id), names).sort((a, b) => Number(b.role === "host") - Number(a.role === "host")),
    })),
    shares: shares.map((share) => ({ ...publicShare(share), sessionId: share.visit_id, referenceUsed: reused.has(share.id) })),
    stats: { ...stats!, revenue: stats!.revenue / 100 },
    paymentReviews: reviews,
  };
}

export async function resolveRequest(ctx: Context, actor: string, input: Input) {
  const id = text(input, "requestId", { min: 1, max: 64, label: "Request" });
  const [resolved] = await ctx.db.batch([
    ctx.db
      .prepare("UPDATE service_requests SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ? AND status <> 'resolved'")
      .bind(ctx.now, actor, id),
    record(ctx, actor, "resolveRequest", id),
  ]);
  if (resolved!.meta.changes !== 1) {
    const known = await ctx.db.prepare("SELECT 1 AS found FROM service_requests WHERE id = ?").bind(id).first();
    if (!known) throw new AppError(404, "not_found", "That request could not be found.");
  }
  return { resolved: true };
}
