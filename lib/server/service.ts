import { type GuestIssue, ISSUE_CATEGORIES, type StaffIssue } from "../shared/operations";
import { record } from "./audit";
import { AppError, type Context, rows } from "./context";
import { newId } from "./crypto";
import { requireGuest } from "./guests";
import { type Input, oneOf, text } from "./input";
import { limit } from "./limits";

/** Tells the table someone is on the way. The request stays open until it is resolved. */
export async function acknowledgeRequest(ctx: Context, actor: string, input: Input) {
  const id = text(input, "requestId", { min: 1, max: 64, label: "Request" });
  await ctx.db.batch([
    ctx.db.prepare("UPDATE service_requests SET acknowledged_at = ? WHERE id = ? AND status = 'open' AND acknowledged_at IS NULL").bind(ctx.now, id),
    record(ctx, actor, "acknowledgeRequest", id),
  ]);
  return { acknowledged: true };
}

/** Works after payment too, so a problem with the bill can still be reported. */
export async function reportIssue(ctx: Context, input: Input) {
  const guest = await requireGuest(ctx);
  await limit(ctx, `issue:${guest.memberId}`, 5, 600);
  const category = oneOf(input, "category", ISSUE_CATEGORIES, "Subject");
  const message = text(input, "message", { min: 1, max: 500, label: "Your message", lines: true });
  await ctx.db
    .prepare("INSERT INTO guest_issues (id, visit_id, member_id, category, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(newId(), guest.visit.id, guest.memberId, category, message, ctx.now, ctx.now)
    .run();
  return { reported: true };
}

/** Only the phone that reported an issue sees it again. */
export const memberIssues = (ctx: Context, memberId: string) =>
  rows<GuestIssue>(
    ctx.db
      .prepare("SELECT id, category, message, status, created_at AS createdAt FROM guest_issues WHERE member_id = ? ORDER BY created_at DESC LIMIT 20")
      .bind(memberId),
  );

export async function updateIssue(ctx: Context, actor: string, input: Input) {
  const id = text(input, "id", { min: 1, max: 64, label: "Report" });
  const status = oneOf(input, "status", ["acknowledged", "resolved"] as const, "Status");
  const [updated] = await ctx.db.batch([
    ctx.db
      .prepare("UPDATE guest_issues SET status = ?, updated_at = ?, handled_by = ? WHERE id = ? AND status <> 'resolved'")
      .bind(status, ctx.now, actor, id),
    record(ctx, actor, "issueUpdate", id, status),
  ]);
  if (updated!.meta.changes !== 1) throw new AppError(409, "issue_changed", "This report has already been resolved.");
  return { status };
}

export const openIssues = (ctx: Context) =>
  rows<StaffIssue>(
    ctx.db.prepare(
      `SELECT i.id, i.category, i.message, i.status, i.created_at AS createdAt, v.table_number AS tableNumber
       FROM guest_issues i JOIN visits v ON v.id = i.visit_id WHERE i.status IN ('open', 'acknowledged') ORDER BY i.created_at LIMIT 100`,
    ),
  );
