import { todayInKolkata } from "../shared/booking";
import { RECOUNT } from "./billing";
import { type Context, rows } from "./context";
import { guestDataDays } from "./features";
import { count, forgive } from "./limits";

const DAY = 24 * 3600;
/** After a long wait there may be thousands of old bills. One sign-in clears this many, and the next one goes on. */
const AT_ONCE = 1000;

/** Small jobs for once a day. They run when somebody on the team signs in, and never stop a sign-in. */
export async function dailyUpkeep(ctx: Context) {
  if ((await count(ctx, "upkeep", DAY)) > 1) return;
  let done = false;
  try {
    await ctx.db.batch([ctx.db.prepare(RECOUNT)]);
    done = await forgetGuests(ctx);
  } catch (error) {
    console.error("upkeep_failed", ctx.requestId, error instanceof Error ? error.name : typeof error);
  }
  if (!done) await forgive(ctx, "upkeep", DAY); // The next sign-in tries again.
}

/**
 * Removes what says who a guest was and what they wrote, once a visit or booking is older than the restaurant wants to
 * keep it. Every bill, payment and rating stays. A bill that is still unpaid keeps its names until it is settled.
 * Returns false when there is more to do.
 */
async function forgetGuests(ctx: Context) {
  const days = guestDataDays(ctx.settings);
  if (days === null) return true;
  const before = ctx.now - days * DAY * 1000;
  const old = await rows<{ id: string }>(
    ctx.db.prepare("SELECT id FROM visits WHERE cleared_at IS NULL AND created_at < ? AND status <> 'open' ORDER BY created_at LIMIT ?").bind(before, AT_ONCE),
  );
  const ids = JSON.stringify(old.map((visit) => visit.id));
  const listed = "IN (SELECT value FROM json_each(?))";
  const ofVisits = (sql: string) => ctx.db.prepare(`${sql} ${listed}`).bind(ids);
  const ofBookings = (sql: string) => ctx.db.prepare(`${sql} reservation_id IN (SELECT id FROM reservations WHERE day < ? AND phone <> '')`).bind(todayInKolkata(before));
  await ctx.db.batch([
    // A receipt names the people who split the bill, one on each line. They become Guest 1, Guest 2 and so on. This comes
    // first, because it looks the names up.
    ctx.db
      .prepare(
        `UPDATE receipts SET body = (
           WITH RECURSIVE paper (done, text) AS (
             SELECT 0, receipts.body
             UNION ALL
             SELECT done + 1, REPLACE(text, char(10) || s.name || ' (', char(10) || 'Guest ' || (done + 1) || ' (')
             FROM paper JOIN bill_shares s ON s.visit_id = receipts.visit_id AND s.position = done
           ) SELECT text FROM paper ORDER BY done DESC LIMIT 1)
         WHERE visit_id ${listed} AND EXISTS (SELECT 1 FROM bill_shares WHERE visit_id = receipts.visit_id)`,
      )
      .bind(ids),
    ofVisits("UPDATE bill_shares SET name = '' WHERE visit_id"),
    ofVisits("UPDATE visit_members SET name = '', diner_id = NULL WHERE visit_id"),
    ofVisits("DELETE FROM join_requests WHERE visit_id"),
    ofVisits("UPDATE service_requests SET note = '' WHERE note <> '' AND visit_id"),
    ofVisits("UPDATE guest_issues SET message = '' WHERE message <> '' AND visit_id"),
    ofVisits("UPDATE reviews SET comment = '' WHERE comment <> '' AND visit_id"),
    ctx.db.prepare(`UPDATE order_lines SET note = '' WHERE note <> '' AND order_id IN (SELECT id FROM orders WHERE visit_id ${listed})`).bind(ids),
    ofVisits("UPDATE staff_audit SET detail = '' WHERE action IN ('seatGuest', 'makeHost') AND target"),
    ctx.db.prepare(`UPDATE visits SET cleared_at = ? WHERE id ${listed}`).bind(ctx.now, ids),
    ofBookings("UPDATE preorder_lines SET note = '' WHERE note <> '' AND"),
    ofBookings("UPDATE preorders SET staff_note = '' WHERE staff_note <> '' AND"),
    ctx.db
      .prepare("UPDATE reservations SET name = '', phone = '', email = '', notes = '', occasion = '', seating = '' WHERE day < ? AND phone <> ''")
      .bind(todayInKolkata(before)),
    ctx.db
      .prepare("UPDATE waitlist SET name = '', phone = '', seating = '' WHERE status NOT IN ('waiting', 'offered') AND updated_at < ? AND phone <> ''")
      .bind(before),
    ctx.db.prepare("DELETE FROM phone_codes WHERE created_at < ?").bind(ctx.now - DAY * 1000),
    ctx.db.prepare("DELETE FROM diner_passes WHERE expires_at < ?").bind(ctx.now),
    // A number goes with the last visit it belongs to.
    ctx.db
      .prepare(
        `DELETE FROM diners WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM visit_members WHERE diner_id = diners.id)
           AND NOT EXISTS (SELECT 1 FROM join_requests WHERE diner_id = diners.id)
           AND NOT EXISTS (SELECT 1 FROM diner_passes WHERE diner_id = diners.id)`,
      )
      .bind(before),
  ]);
  return old.length < AT_ONCE;
}
