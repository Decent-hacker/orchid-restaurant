import type { PaymentReview } from "../shared/types";
import { AppError, type Context, isUniqueViolation, rows } from "./context";
import { findShare, settle, type ShareRow } from "./billing";
import { newId } from "./crypto";
import { requireGuest, requireOpen, type Visit } from "./guests";
import { type Input, paise, text } from "./input";
import {
  checkoutSignatureValid,
  createProviderOrder,
  listProviderPayments,
  paymentMode,
  requireHuman,
  webhookSignatureValid,
} from "./integrations";
import { limit } from "./limits";

interface PaymentOrder {
  id: string;
  visit_id: string;
  share_id: string | null;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  amount_paise: number;
  currency: string;
  status: "opening" | "created" | "paid" | "failed" | "expired";
  created_at: number;
}

/** After this long without a captured payment, staff may release a checkout so the guest can pay another way. */
const CHECKOUT_EXPIRY = 20 * 60 * 1000;

const activeOrder = (ctx: Context, visitId: string, shareId: string | null) =>
  ctx.db
    .prepare(
      `SELECT * FROM payment_orders WHERE visit_id = ? AND COALESCE(share_id, '') = ? AND status IN ('opening', 'created', 'paid')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(visitId, shareId ?? "")
    .first<PaymentOrder>();

function requireOnline(ctx: Context) {
  const mode = paymentMode(ctx.settings);
  if (mode === "off") throw new AppError(409, "not_configured", "Online payment is not available. Please ask the team.");
  return mode;
}

/** Opens, or resumes, one provider checkout. The amount comes from the stored bill, never from the page. */
export async function openCheckout(ctx: Context, input: Input, forShare: boolean) {
  const { visit } = await requireGuest(ctx);
  requireOpen(visit);
  const mode = requireOnline(ctx);
  await limit(ctx, `checkout-visit:${visit.id}`, 6, 600);
  // Every table pays from the same Wi-Fi address, so this one is only a ceiling. The limit above does the work.
  await limit(ctx, `checkout-ip:${ctx.network}`, 60, 600);
  await requireHuman(ctx, input.challengeToken, "checkout");

  let share: ShareRow | null = null;
  let amount: number;
  if (forShare) {
    share = await findShare(ctx, visit.id, input);
    if (share.paid_at) throw new AppError(409, "already_paid", "This share is already paid.");
    // Taken before the provider is asked, so a cash request sent at the same moment cannot also be accepted.
    const taken = await ctx.db
      .prepare(
        `UPDATE bill_shares SET method = 'razorpay', status = 'pending' WHERE id = ? AND paid_at IS NULL
           AND (method IS NULL OR method = 'razorpay')`,
      )
      .bind(share.id)
      .run();
    if (taken.meta.changes !== 1)
      throw new AppError(409, "payment_started", "Staff have been asked to collect this share another way.");
    amount = share.amount_paise;
  } else {
    if (visit.payment_requested && visit.payment_method !== "razorpay")
      throw new AppError(409, "payment_started", "Another payment is already in progress for this bill.");
    const tip = visit.payment_requested ? visit.tip_paise : paise(input.tip, { min: 0, max: 10_000, label: "Tip" });
    const locked = await ctx.db
      .prepare(
        `UPDATE visits SET payment_requested = 1, payment_method = 'razorpay', tip_paise = ? WHERE id = ? AND status = 'open'
           AND (payment_requested = 0 OR payment_method = 'razorpay')
           AND EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status = 'served')
           AND NOT EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status NOT IN ('served', 'cancelled'))
         RETURNING tip_paise + tax_paise + (SELECT SUM(total_paise) FROM orders WHERE visit_id = visits.id AND status <> 'cancelled') AS total`,
      )
      .bind(tip, visit.id)
      .first<{ total: number }>();
    if (!locked) throw new AppError(409, "not_served", "Every dish must be served before paying online.");
    amount = locked.total;
  }

  const details = (order: PaymentOrder) => ({
    keyId: ctx.settings.RAZORPAY_KEY_ID,
    amount: order.amount_paise,
    currency: order.currency,
    orderId: order.provider_order_id,
    testMode: mode === "test",
  });
  const existing = await activeOrder(ctx, visit.id, share?.id ?? null);
  if (existing?.status === "created" && existing.amount_paise === amount) return details(existing);
  const busy = new AppError(409, "checkout_opening", "Checkout is already opening on another phone. Try again in a moment.");
  // A checkout that never finished opening is replaced after a short wait.
  if (existing?.status === "opening" && ctx.now - existing.created_at < 30_000) throw busy;
  if (existing?.status === "opening")
    await ctx.db.prepare("UPDATE payment_orders SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'opening'").bind(ctx.now, existing.id).run();

  const id = newId();
  try {
    await ctx.db
      .prepare(
        `INSERT INTO payment_orders (id, visit_id, share_id, amount_paise, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'opening', ?, ?)`,
      )
      .bind(id, visit.id, share?.id ?? null, amount, ctx.now, ctx.now)
      .run();
  } catch (error) {
    if (isUniqueViolation(error)) throw busy;
    throw error;
  }
  try {
    const created = await createProviderOrder(ctx, amount, id);
    if (created.amount !== amount || created.currency !== "INR")
      throw new AppError(502, "provider_mismatch", "The payment provider returned a different amount. Nothing was charged.");
    await ctx.db
      .prepare("UPDATE payment_orders SET provider_order_id = ?, status = 'created', updated_at = ? WHERE id = ?")
      .bind(created.id, ctx.now, id)
      .run();
    return details({ provider_order_id: created.id, amount_paise: amount, currency: "INR" } as PaymentOrder);
  } catch (error) {
    // Nothing was charged, so the guest is free to choose any method again, unless another phone has a checkout open.
    const noneOpen = `NOT EXISTS (SELECT 1 FROM payment_orders WHERE visit_id = ? AND COALESCE(share_id, '') = ? AND status IN ('opening', 'created'))`;
    await ctx.db.batch([
      ctx.db.prepare("UPDATE payment_orders SET status = 'failed', updated_at = ? WHERE id = ?").bind(ctx.now, id),
      share
        ? ctx.db
            .prepare(`UPDATE bill_shares SET method = NULL, status = 'open' WHERE id = ? AND paid_at IS NULL AND method = 'razorpay' AND ${noneOpen}`)
            .bind(share.id, visit.id, share.id)
        : ctx.db
            .prepare(`UPDATE visits SET payment_requested = 0, payment_method = NULL WHERE id = ? AND payment_method = 'razorpay' AND status = 'open' AND ${noneOpen}`)
            .bind(visit.id, visit.id, ""),
    ]);
    throw error;
  }
}

/** Accepts a captured payment for the checkout it belongs to, whatever told us about it. */
async function acceptCaptured(
  ctx: Context,
  order: PaymentOrder,
  payment: { id: string; amount: number; currency: string; status: string },
  actor: string,
): Promise<"settled" | "duplicate" | "mismatch"> {
  if (payment.status !== "captured" || payment.currency !== "INR" || payment.amount !== order.amount_paise) return "mismatch";
  if (order.provider_payment_id === payment.id) return "duplicate";
  const result = await settle(
    ctx,
    {
      visitId: order.visit_id,
      shareId: order.share_id,
      amountPaise: payment.amount,
      method: "razorpay",
      actor,
      providerPaymentId: payment.id,
    },
    [
      ctx.db
        .prepare(
          `UPDATE payment_orders SET status = 'paid', provider_payment_id = ?, updated_at = ? WHERE id = ?
             AND EXISTS (SELECT 1 FROM settlements WHERE provider_payment_id = ?)`,
        )
        .bind(payment.id, ctx.now, order.id, payment.id),
    ],
  );
  if (result.settled) return "settled";
  const known = await ctx.db
    .prepare("SELECT 1 AS found FROM settlements WHERE provider_payment_id = ?")
    .bind(payment.id)
    .first();
  return known ? "duplicate" : "mismatch";
}

/** One payment is one event, whoever reports it. A provider may send the same news again under a new delivery number. */
const eventId = (paymentId: string) => `payment.captured:${paymentId}`;

const recordForReview = (ctx: Context, order: PaymentOrder, paymentId: string) =>
  ctx.db
    .prepare(
      `INSERT OR IGNORE INTO payment_events (id, type, provider_order_id, provider_payment_id, outcome, received_at)
       VALUES (?, 'reconciliation', ?, ?, 'needs_review', ?)`,
    )
    .bind(eventId(paymentId), order.provider_order_id, paymentId, ctx.now)
    .run();

/** Asks the provider for the truth about a checkout and settles it if a payment was captured. */
async function reconcile(ctx: Context, order: PaymentOrder, actor: string) {
  if (order.status === "paid") return true;
  if (!order.provider_order_id) return false;
  for (const payment of await listProviderPayments(ctx, order.provider_order_id)) {
    if (payment.status !== "captured" || payment.order_id !== order.provider_order_id) continue;
    const outcome = await acceptCaptured(ctx, order, payment, actor);
    if (outcome !== "mismatch") return true;
    await recordForReview(ctx, order, payment.id);
  }
  return false;
}

async function paidNow(ctx: Context, visitId: string, shareId: string | null) {
  const visit = await ctx.db.prepare("SELECT status FROM visits WHERE id = ?").bind(visitId).first<Visit>();
  const billPaid = visit?.status === "paid";
  if (!shareId) return { paid: billPaid, bill: { paid: billPaid } };
  const share = await ctx.db.prepare("SELECT paid_at FROM bill_shares WHERE id = ?").bind(shareId).first<ShareRow>();
  return { paid: Boolean(share?.paid_at), bill: { paid: billPaid } };
}

/**
 * The browser's success message. It never settles a bill by itself: test mode asks the provider,
 * live mode waits for the signed webhook.
 */
export async function verifyCheckout(ctx: Context, input: Input, forShare: boolean) {
  const { visit } = await requireGuest(ctx);
  const mode = requireOnline(ctx);
  await limit(ctx, `verify:${visit.id}`, 20, 600);
  const share = forShare ? await findShare(ctx, visit.id, input) : null;
  const orderId = text(input, "razorpay_order_id", { min: 1, max: 100, label: "Payment order" });
  const paymentId = text(input, "razorpay_payment_id", { min: 1, max: 100, label: "Payment" });
  const signature = text(input, "razorpay_signature", { min: 1, max: 200, label: "Payment signature" });
  const order = await activeOrder(ctx, visit.id, share?.id ?? null);
  if (!order || order.provider_order_id !== orderId || !(await checkoutSignatureValid(ctx, orderId, paymentId, signature)))
    throw new AppError(400, "payment_not_verified", "This payment could not be verified.");
  if (mode === "test") await reconcile(ctx, order, "provider");
  return paidNow(ctx, visit.id, share?.id ?? null);
}

export async function checkPayment(ctx: Context, input: Input) {
  const { visit } = await requireGuest(ctx);
  const mode = requireOnline(ctx);
  await limit(ctx, `verify:${visit.id}`, 20, 600);
  const share = input.shareId ? await findShare(ctx, visit.id, input) : null;
  const order = await activeOrder(ctx, visit.id, share?.id ?? null);
  if (order && mode === "test") await reconcile(ctx, order, "provider");
  return paidNow(ctx, visit.id, share?.id ?? null);
}

/** Staff check. Settles a captured payment, or releases a checkout that was abandoned long ago. */
export async function staffReconcile(ctx: Context, actor: string, input: Input) {
  requireOnline(ctx);
  const shareId = input.shareId ? text(input, "shareId", { min: 1, max: 64, label: "Guest share" }) : null;
  const visitId = shareId
    ? (await ctx.db.prepare("SELECT visit_id FROM bill_shares WHERE id = ?").bind(shareId).first<{ visit_id: string }>())?.visit_id
    : text(input, "sessionId", { min: 1, max: 64, label: "Bill" });
  const order = visitId ? await activeOrder(ctx, visitId, shareId) : null;
  if (!visitId || !order) throw new AppError(404, "not_found", "There is no online checkout to check.");
  if (await reconcile(ctx, order, actor)) return paidNow(ctx, visitId, shareId);
  if (ctx.now - order.created_at < CHECKOUT_EXPIRY) return { ...(await paidNow(ctx, visitId, shareId)), released: false };
  await ctx.db.batch([
    ctx.db.prepare("UPDATE payment_orders SET status = 'expired', updated_at = ? WHERE id = ? AND status <> 'paid'").bind(ctx.now, order.id),
    shareId
      ? ctx.db.prepare("UPDATE bill_shares SET method = NULL, status = 'open' WHERE id = ? AND paid_at IS NULL AND method = 'razorpay'").bind(shareId)
      : ctx.db.prepare("UPDATE visits SET payment_requested = 0, payment_method = NULL WHERE id = ? AND status = 'open' AND payment_method = 'razorpay'").bind(visitId),
    ctx.db
      .prepare("INSERT INTO staff_audit (id, actor, action, target, detail, created_at) VALUES (?, ?, 'releaseCheckout', ?, ?, ?)")
      .bind(newId(), actor, shareId ?? visitId, order.provider_order_id ?? "", ctx.now),
  ]);
  return { ...(await paidNow(ctx, visitId, shareId)), released: true };
}

/** Provider differences that nobody has looked at yet. */
export const paymentReviews = (ctx: Context) =>
  rows<PaymentReview>(
    ctx.db.prepare(
      `SELECT e.id, CASE WHEN e.type LIKE 'refund.%' THEN 'refund' WHEN e.type LIKE 'payment.dispute.%' THEN 'dispute' ELSE 'mismatch' END AS kind, e.provider_order_id AS providerOrderId, e.provider_payment_id AS providerPaymentId, e.received_at AS receivedAt, v.table_number AS tableNumber
       FROM payment_events e LEFT JOIN payment_orders p ON p.provider_order_id = e.provider_order_id LEFT JOIN visits v ON v.id = p.visit_id
       WHERE e.outcome = 'needs_review' AND e.reviewed_at IS NULL ORDER BY e.received_at DESC LIMIT 50`,
    ),
  );

export async function markReviewed(ctx: Context, actor: string, input: Input) {
  const id = text(input, "eventId", { min: 1, max: 200, label: "Payment event" });
  await ctx.db.batch([
    ctx.db.prepare("UPDATE payment_events SET reviewed_at = ? WHERE id = ? AND reviewed_at IS NULL").bind(ctx.now, id),
    ctx.db
      .prepare("INSERT INTO staff_audit (id, actor, action, target, created_at) SELECT ?, ?, 'paymentReviewed', ?, ? WHERE changes() = 1")
      .bind(newId(), actor, id, ctx.now),
  ]);
  return { reviewed: true };
}

type Entity = Record<string, unknown> | undefined;

/** Money going back never changes a bill here. Staff are told, because the bill still shows as paid. */
async function recordMoneyBack(ctx: Context, type: string, entity: Entity) {
  const paymentId = String(entity?.payment_id ?? "");
  const settled = await ctx.db
    .prepare(
      `SELECT p.provider_order_id FROM settlements s JOIN payment_orders p ON p.provider_payment_id = s.provider_payment_id
       WHERE s.provider_payment_id = ?`,
    )
    .bind(paymentId)
    .first<{ provider_order_id: string }>();
  if (!settled) return { outcome: "ignored" };
  const stored = await ctx.db
    .prepare(
      `INSERT OR IGNORE INTO payment_events (id, type, provider_order_id, provider_payment_id, outcome, received_at) VALUES (?, ?, ?, ?, 'needs_review', ?)`,
    )
    .bind(`${type}:${String(entity?.id ?? "")}`.slice(0, 200), type, settled.provider_order_id, paymentId, ctx.now)
    .run();
  return { outcome: stored.meta.changes === 1 ? "needs_review" : "duplicate" };
}

/** Signed provider event. This is the only thing that settles a live payment without staff. */
export async function handleWebhook(ctx: Context, rawBody: string, signature: string | null) {
  requireOnline(ctx);
  if (!signature || !(await webhookSignatureValid(ctx, rawBody, signature)))
    throw new AppError(401, "bad_signature", "The event signature is not valid.");
  let event: { event?: unknown; payload?: Record<"payment" | "refund" | "dispute", { entity?: Entity } | undefined> };
  try {
    event = JSON.parse(rawBody) as typeof event;
  } catch {
    throw new AppError(400, "invalid_input", "The event is not valid.");
  }
  if (event.event === "refund.processed") return recordMoneyBack(ctx, event.event, event.payload?.refund?.entity);
  if (event.event === "payment.dispute.created") return recordMoneyBack(ctx, event.event, event.payload?.dispute?.entity);
  const entity = event.payload?.payment?.entity;
  if (event.event !== "payment.captured" || !entity) return { outcome: "ignored" };
  const payment = {
    id: String(entity.id ?? ""),
    order_id: String(entity.order_id ?? ""),
    amount: Number(entity.amount),
    currency: String(entity.currency ?? ""),
    status: String(entity.status ?? ""),
  };
  // Built from the signed body. The delivery number in the headers is not covered by the signature.
  const id = eventId(payment.id).slice(0, 200);
  const seen = await ctx.db.prepare("SELECT outcome FROM payment_events WHERE id = ?").bind(id).first<{ outcome: string }>();
  if (seen) return { outcome: "duplicate" };
  const order = await ctx.db
    .prepare("SELECT * FROM payment_orders WHERE provider_order_id = ?")
    .bind(payment.order_id)
    .first<PaymentOrder>();
  const result = order ? await acceptCaptured(ctx, order, payment, "provider") : "mismatch";
  const outcome = result === "mismatch" ? "needs_review" : result;
  await ctx.db
    .prepare(
      `INSERT OR IGNORE INTO payment_events (id, type, provider_order_id, provider_payment_id, outcome, received_at) VALUES (?, 'payment.captured', ?, ?, ?, ?)`,
    )
    .bind(id, payment.order_id, payment.id, outcome, ctx.now)
    .run();
  return { outcome };
}
