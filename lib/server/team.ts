import type { MemberRole, TeamMember, TeamState } from "../shared/types";
import { record } from "./audit";
import { AppError, type Context, isUniqueViolation, rows } from "./context";
import { newCode, newId, sha256 } from "./crypto";
import { type Input, oneOf, text } from "./input";

const KEY_LENGTH = 16;
const MAX_MEMBERS = 60;
const ROLES: readonly MemberRole[] = ["full", "kitchen"];
const hashKey = (key: string) => sha256(`staff-key:${key}`);
const newKey = () => newCode(KEY_LENGTH);
/** Easier to read aloud and to type on a tablet. The dashes are optional when signing in. */
const shown = (key: string) => key.replace(/(.{4})(?=.)/g, "$1-");

/**
 * Signs in the person a personal key belongs to, if there is one. The key is long and random, so its hash can be looked
 * up directly. Looking it up and opening the session is one step: a key that is replaced at this very moment either
 * opens nothing, or opens a session that the replacement then ends.
 */
export async function openMemberSession(ctx: Context, attempt: string, id: string, expires: number) {
  const key = attempt.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (key.length !== KEY_LENGTH) return null;
  return ctx.db
    .prepare(
      `INSERT INTO staff_sessions (id, member_id, created_at, expires_at)
       SELECT ?, m.id, ?, ? FROM staff_members m WHERE m.key_hash = ? AND m.removed_at IS NULL`,
    )
    .bind(id, ctx.now, expires, await hashKey(key));
}

const endSessions = (ctx: Context, id: string) =>
  ctx.db.prepare("UPDATE staff_sessions SET revoked_at = ? WHERE member_id = ? AND revoked_at IS NULL").bind(ctx.now, id);
const readId = (input: Input) => text(input, "id", { min: 1, max: 64, label: "Team member" });
const gone = () => new AppError(404, "not_found", "That team member has already been removed.");

/** The key is in this one reply and nowhere else. A lost key is replaced, never looked up. */
export async function addMember(ctx: Context, actor: string, input: Input) {
  const name = text(input, "name", { min: 1, max: 40, label: "Name" });
  // A page that was open before there was a choice sends none, and means the whole desk.
  const role = input.role === undefined ? "full" : oneOf(input, "role", ROLES, "Access");
  const id = newId();
  const key = newKey();
  try {
    const [added] = await ctx.db.batch([
      ctx.db
        .prepare(
          `INSERT INTO staff_members (id, name, role, key_hash, created_at)
           SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM staff_members WHERE removed_at IS NULL) < ?`,
        )
        .bind(id, name, role, await hashKey(key), ctx.now, MAX_MEMBERS),
      record(ctx, actor, "teamAdd", id, role === "kitchen" ? `${name} (kitchen only)` : name),
    ]);
    if (added!.meta.changes !== 1) throw new AppError(409, "team_full", `A team can have up to ${MAX_MEMBERS} people. Remove someone first.`);
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError(409, "name_taken", `${name} already has a sign-in. Add a surname or an initial.`);
    throw error;
  }
  return { id, name, key: shown(key) };
}

/** For a key that was lost or seen by somebody else. The old one stops at once, on every device. */
export async function replaceMemberKey(ctx: Context, actor: string, input: Input) {
  const id = readId(input);
  const key = newKey();
  const member = await ctx.db.prepare("SELECT name FROM staff_members WHERE id = ? AND removed_at IS NULL").bind(id).first<{ name: string }>();
  if (!member) throw gone();
  const [replaced] = await ctx.db.batch([
    ctx.db.prepare("UPDATE staff_members SET key_hash = ? WHERE id = ? AND removed_at IS NULL").bind(await hashKey(key), id),
    record(ctx, actor, "teamKey", id, member.name),
    endSessions(ctx, id),
  ]);
  if (replaced!.meta.changes !== 1) throw gone();
  return { id, name: member.name, key: shown(key) };
}

/** The name stays in the history of what this person did. */
export async function removeMember(ctx: Context, actor: string, input: Input) {
  const id = readId(input);
  const [removed] = await ctx.db.batch([
    ctx.db.prepare("UPDATE staff_members SET removed_at = ? WHERE id = ? AND removed_at IS NULL").bind(ctx.now, id),
    record(ctx, actor, "teamRemove", id),
    endSessions(ctx, id),
  ]);
  if (removed!.meta.changes !== 1) throw gone();
  return { removed: true };
}

interface HistoryRow {
  id: string;
  at: number;
  who: string | null;
  action: string;
  target: string;
  detail: string;
  table_number: number | null;
  about: string | null;
}

const ORDER_STEPS: Record<string, string> = {
  cooking: "sent an order to the kitchen",
  ready: "marked an order ready",
  served: "marked an order served",
  cancelled: "cancelled an order",
};
const PAID_BY: Record<string, string> = { cash: "in cash", bank: "by bank transfer", razorpay: "online" };
/** Every recorded action in plain words. */
const SENTENCES: Record<string, (row: HistoryRow) => string> = {
  orderStatus: ({ detail }) => ORDER_STEPS[detail.split("→").at(-1)!.trim()] ?? "changed an order",
  stationReady: ({ detail }) => `marked ${detail} ready`,
  settle: ({ detail }) => {
    const [method = "", paise] = detail.split(" ");
    return `confirmed ₹${(Number(paise) / 100).toLocaleString("en-IN")} received ${PAID_BY[method] ?? ""}`.trim();
  },
  releaseCheckout: () => "released an unfinished online checkout",
  paymentReviewed: () => "marked a provider payment as reviewed",
  closeVisit: () => "closed the guest session",
  guestsLeft: () => "freed the table of guests who left without paying",
  reopenBill: () => "opened a bill again for new orders",
  seatGuest: ({ detail }) => `seated ${detail} without a mobile number`,
  joinAccept: ({ about }) => `let ${about ?? "a guest"} join the table`,
  joinDecline: ({ about }) => `did not let ${about ?? "a guest"} join the table`,
  makeHost: ({ detail }) => `made ${detail || "another guest"} the host`,
  resolveRequest: () => "resolved a guest request",
  acknowledgeRequest: () => "went to a guest request",
  issueUpdate: ({ detail }) => `marked a guest report as ${detail}`,
  menuUpdate: ({ about }) => `changed ${about ?? "a dish"} on the menu`,
  tableCodeChange: () => "replaced the table’s QR code",
  tableClose: ({ detail }) => `closed table ${detail}`,
  tableReopen: () => "reopened a closed table",
  waitlistOffer: ({ detail }) => `offered table ${detail} to a waiting party`,
  waitlistUpdate: ({ detail }) => `marked a waiting party as ${detail}`,
  reservationPolicy: () => "changed the booking settings",
  preorder: ({ target, detail }) => `marked the preorder of booking ${target} as ${detail}`,
  booking: ({ target, detail }) => `booking ${target}: ${detail}`,
  teamAdd: ({ detail }) => `added ${detail} to the team`,
  teamKey: ({ detail }) => `made a new key for ${detail}`,
  teamRemove: ({ about }) => `removed ${about ?? "someone"} from the team`,
};

/** Who can sign in, and the last things anybody did. Sign-ins with the main key have no name. */
export async function teamState(ctx: Context): Promise<TeamState> {
  const [members, history] = await Promise.all([
    rows<TeamMember>(
      ctx.db
        .prepare(
          `SELECT m.id, m.name, m.role, m.created_at AS createdAt, MAX(s.created_at) AS lastSignIn,
                  COALESCE(SUM(s.revoked_at IS NULL AND s.expires_at > ?), 0) AS signedIn
           FROM staff_members m LEFT JOIN staff_sessions s ON s.member_id = m.id
           WHERE m.removed_at IS NULL GROUP BY m.id ORDER BY m.name COLLATE NOCASE`,
        )
        .bind(ctx.now),
    ),
    rows<HistoryRow>(
      ctx.db.prepare(
        `SELECT h.*, m.name AS who, COALESCE(d.name, t.name, j.name) AS about,
                COALESCE(v.table_number, CASE WHEN h.target LIKE 'table:%' THEN CAST(SUBSTR(h.target, 7) AS INTEGER) END) AS table_number
         FROM (
           SELECT * FROM (SELECT id, created_at AS at, actor, action, target, detail FROM staff_audit WHERE actor LIKE 'staff:%' ORDER BY created_at DESC LIMIT 100)
           UNION ALL
           SELECT * FROM (SELECT id, created_at AS at, actor, 'booking' AS action, reservation_id AS target,
                                 CASE WHEN detail <> '' THEN detail ELSE to_status END AS detail
                          FROM reservation_events WHERE actor LIKE 'staff:%' ORDER BY created_at DESC LIMIT 100)
         ) h
         LEFT JOIN staff_members m ON h.actor = 'staff:' || m.id
         LEFT JOIN dishes d ON h.action = 'menuUpdate' AND d.id = h.target
         LEFT JOIN staff_members t ON t.id = h.target
         LEFT JOIN orders o ON o.id = h.target
         LEFT JOIN bill_shares s ON s.id = h.target
         LEFT JOIN service_requests r ON r.id = h.target
         LEFT JOIN guest_issues i ON i.id = h.target
         LEFT JOIN join_requests j ON j.id = h.target
         LEFT JOIN visits v ON v.id = COALESCE(o.visit_id, s.visit_id, r.visit_id, i.visit_id, j.visit_id, h.target)
         ORDER BY h.at DESC, h.id LIMIT 100`,
      ),
    ),
  ]);
  return {
    members: members.map((member) => ({ ...member, signedIn: Boolean(member.signedIn) })),
    history: history.map((row) => ({
      id: row.id,
      at: row.at,
      who: row.who,
      what: SENTENCES[row.action]?.(row) ?? row.action,
      table: row.table_number,
    })),
  };
}
