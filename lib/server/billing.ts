import { combineLines } from "../shared/bill";
import { splitByWeight, splitEvenly } from "../shared/money";
import type { BillShare, GuestState, OrderItem, ServiceRequest } from "../shared/types";
import { wording } from "../shared/wording";
import { record } from "./audit";
import { AppError, type Context, isUniqueViolation, rows, type Statement } from "./context";
import { newId, sha256 } from "./crypto";
import { isOn } from "./features";
import { type Guest, requireGuest, requireOpen, type Visit } from "./guests";
import { type Input, integer, oneOf, paise, text } from "./input";
import { challengeKey, emailEnabled, paymentMode, sendEmail } from "./integrations";
import { limit } from "./limits";
import { loadLines, type OrderRow, publicLine } from "./orders";
import { partyState } from "./party";
import { receiptText } from "./receipt";
import { openToGuests } from "./security";

export interface ShareRow {
  id: string;
  visit_id: string;
  position: number;
  name: string;
  amount_paise: number;
  method: "cash" | "bank" | "razorpay" | null;
  status: "open" | "requested" | "pending" | "paid";
  reference: string;
  paid_at: number | null;
}

export const publicShare = (share: ShareRow): BillShare => ({
  id: share.id,
  name: share.name,
  amount: share.amount_paise / 100,
  method: share.method,
  status: share.status,
  reference: share.reference,
  paidAt: share.paid_at,
});

const loadOrders = (ctx: Context, visitId: string) =>
  rows<OrderRow>(ctx.db.prepare("SELECT * FROM orders WHERE visit_id = ? ORDER BY created_at, id").bind(visitId));
const loadShares = (ctx: Context, visitId: string) =>
  rows<ShareRow>(ctx.db.prepare("SELECT * FROM bill_shares WHERE visit_id = ? ORDER BY position").bind(visitId));

/** Everything the guest page shows, read together from committed data. */
export async function guestState(ctx: Context): Promise<GuestState> {
  const guest = await requireGuest(ctx);
  const { visit } = guest;
  const { settings } = ctx;
  const [table, orders, shares, requests, points] = await Promise.all([
    isOn(ctx, "sharedtable") ? partyState(ctx, guest) : null,
    loadOrders(ctx, visit.id),
    loadShares(ctx, visit.id),
    rows<ServiceRequest>(
      ctx.db
        .prepare(
          `SELECT id, kind, note, status, acknowledged_at AS acknowledgedAt, created_at AS createdAt, resolved_at AS resolvedAt
           FROM service_requests WHERE visit_id = ? ORDER BY created_at DESC, id LIMIT 30`,
        )
        .bind(visit.id),
    ),
    ctx.db
      .prepare(
        `SELECT COALESCE(SUM(points), 0) AS wallet,
                COALESCE(SUM(CASE WHEN visit_id = ? THEN points END), 0) AS visit FROM reward_ledger WHERE wallet_hash = ?`,
      )
      .bind(visit.id, guest.walletHash)
      .first<{ wallet: number; visit: number }>(),
  ]);
  const lines = await loadLines(ctx, orders.map((order) => order.id));
  const food = orders.reduce((sum, order) => sum + (order.status === "cancelled" ? 0 : order.total_paise), 0);
  const total = food + visit.tax_paise + visit.tip_paise;
  const collected = shares.reduce((sum, share) => sum + (share.paid_at ? share.amount_paise : 0), 0);
  const paid = visit.status === "paid";
  const accepted = orders.some((order) => ["cooking", "ready", "served"].includes(order.status));
  const wifi = Boolean(settings.WIFI_NETWORK);
  /** Everybody pays the same bill, so everybody sees its dishes. Who asked for them, and the notes, are for the host. */
  const sharedOrder = (order: OrderRow, items: OrderItem[]) => {
    if (!table) return { items };
    const mine = order.member_id === guest.memberId;
    if (guest.role === "host") return { items, mine, by: table.names.get(order.member_id) };
    return { items: mine ? items : items.map((item) => ({ ...item, note: "" })), mine };
  };
  return {
    session: {
      id: visit.id,
      table: visit.table_number,
      status: visit.status,
      role: guest.role,
      paymentStatus: paid ? "paid" : visit.payment_requested ? "requested" : "unpaid",
      paymentMethod: visit.payment_method,
    },
    orders: orders.map((order) => ({
      id: order.id,
      status: order.status,
      total: order.total_paise / 100,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      estimatedReadyAt: order.estimated_ready_at,
      ...sharedOrder(order, (lines.get(order.id) ?? []).map(publicLine)),
    })),
    ...(table && { party: table.party }),
    requests,
    bill: {
      subtotal: food / 100,
      tax: visit.tax_paise / 100,
      tip: visit.tip_paise / 100,
      total: total / 100,
      split: visit.split_count,
      paid,
      paymentRequested: visit.payment_requested === 1,
      status: paid ? "paid" : visit.payment_requested ? "requested" : "open",
    },
    shares: shares.map(publicShare),
    balance: paid ? 0 : (total - collected) / 100,
    bankTransfer: settings.BANK_TRANSFER_DETAILS ?? null,
    // The password is only for guests whose order staff have accepted, while the visit is open.
    wifi: {
      configured: wifi,
      network: wifi && accepted && visit.status === "open" ? (settings.WIFI_NETWORK ?? null) : null,
      password: wifi && accepted && visit.status === "open" ? (settings.WIFI_PASSWORD ?? null) : null,
    },
    rewards: { points: points?.visit ?? 0, walletPoints: points?.wallet ?? 0 },
    integrations: {
      onlinePayments: paymentMode(settings) !== "off",
      emailReceipts: emailEnabled(settings),
      challengeKey: paymentMode(settings) !== "off" ? challengeKey(settings) : null,
    },
  };
}

async function billTotals(ctx: Context, visit: Visit) {
  const orders = (await loadOrders(ctx, visit.id)).filter((order) => order.status !== "cancelled");
  return {
    orders,
    food: orders.reduce((sum, order) => sum + order.total_paise, 0),
    allServed: orders.length > 0 && orders.every((order) => order.status === "served"),
  };
}

/** Asks staff to collect cash for the whole bill. */
export async function requestCash(ctx: Context, input: Input) {
  const { visit } = await requireGuest(ctx);
  requireOpen(visit);
  oneOf(input, "method", ["cash"] as const, "Payment method");
  const tip = paise(input.tip, { min: 0, max: 10_000, label: "Tip" });
  const split = integer(input, "split", { min: 1, max: 12, label: "Split" });
  const updated = await ctx.db
    .prepare(
      `UPDATE visits SET payment_requested = 1, payment_method = 'cash', tip_paise = ?, split_count = ?
       WHERE id = ? AND status = 'open' AND payment_requested = 0
         AND EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status <> 'cancelled')`,
    )
    .bind(tip, split, visit.id)
    .run();
  if (updated.meta.changes === 1) return { requested: true };
  // Another guest at the table may have asked a moment ago, so the bill is read again.
  const { visit: latest } = await requireGuest(ctx);
  requireOpen(latest);
  if (latest.payment_requested && latest.payment_method === "cash") return { requested: true };
  if (latest.payment_requested)
    throw new AppError(409, "payment_started", "Another payment is already in progress for this bill.");
  throw new AppError(409, "nothing_to_pay", "Order something before asking for the bill.");
}

/** Which guest pays which line. Every line on the bill must have exactly one payer. */
function readAssignments(input: Input, lineIds: string[], guests: number) {
  if (input.assignments === undefined || input.assignments === null) return null;
  const invalid = (message: string) => new AppError(400, "invalid_input", message);
  if (!Array.isArray(input.assignments)) throw invalid("Choose who pays for each dish.");
  const payer = new Map<string, number>();
  for (const entry of input.assignments as Input[]) {
    const lineId = text(entry ?? {}, "lineId", { min: 1, max: 64, label: "Dish" });
    const guest = integer(entry, "guest", { min: 0, max: guests - 1, label: "Guest" });
    if (!lineIds.includes(lineId)) throw invalid("A dish in the split is not on this bill.");
    if (payer.has(lineId)) throw invalid("A dish can only be assigned to one guest.");
    payer.set(lineId, guest);
  }
  if (payer.size !== lineIds.length) throw invalid("Choose who pays for each dish.");
  return payer;
}

/** Locks the bill into exact guest balances, either equal or by dish. */
export async function splitBill(ctx: Context, input: Input) {
  const { visit } = await requireGuest(ctx);
  requireOpen(visit);
  const tip = paise(input.tip, { min: 0, max: 10_000, label: "Tip" });
  if (!Array.isArray(input.names) || input.names.length < 1 || input.names.length > 12)
    throw new AppError(400, "invalid_input", "Choose between 1 and 12 guests.");
  const names = input.names.map((name) => text({ name }, "name", { min: 1, max: 40, label: "Guest name" }));
  const { orders, food, allServed } = await billTotals(ctx, visit);
  if (!allServed)
    throw new AppError(409, "not_served", "Every dish must be served before creating separate balances.");
  const lines = [...(await loadLines(ctx, orders.map((order) => order.id))).values()].flat();
  const payer = readAssignments(input, lines.map((line) => line.id), names.length);
  const extras = visit.tax_paise + tip;
  let amounts: number[];
  if (payer) {
    const dishes = names.map(() => 0);
    for (const line of lines) dishes[payer.get(line.id)!]! += line.total_paise;
    const added = splitByWeight(extras, dishes);
    amounts = dishes.map((amount, index) => amount + added[index]!);
    if (amounts.some((amount) => amount === 0))
      throw new AppError(400, "invalid_input", "Give every guest at least one dish, or reduce the number of guests.");
  } else amounts = splitEvenly(food + extras, names.length);

  const lock = newId();
  const shareIds = names.map(() => newId());
  const guard = `FROM visits WHERE id = ? AND status = 'open' AND payment_method = 'split' AND split_lock = ?`;
  const statements: Statement[] = [
    // The bill total is checked again here, so an order added a moment ago cannot be left out of the split.
    ctx.db
      .prepare(
        `UPDATE visits SET payment_requested = 1, payment_method = 'split', tip_paise = ?, split_count = ?, split_lock = ?
         WHERE id = ? AND status = 'open' AND payment_requested = 0
           AND (SELECT COALESCE(SUM(total_paise), 0) FROM orders WHERE visit_id = visits.id AND status <> 'cancelled') = ?
           AND NOT EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status NOT IN ('served', 'cancelled'))`,
      )
      .bind(tip, names.length, lock, visit.id, food),
    ...names.map((name, position) =>
      ctx.db
        .prepare(
          `INSERT INTO bill_shares (id, visit_id, position, name, amount_paise, created_at) SELECT ?, id, ?, ?, ?, ? ${guard}`,
        )
        .bind(shareIds[position], position, name, amounts[position], ctx.now, visit.id, lock),
    ),
  ];
  if (payer)
    for (const [lineId, guest] of payer)
      statements.push(
        ctx.db.prepare(`INSERT INTO share_lines (line_id, share_id) SELECT ?, ? ${guard}`).bind(lineId, shareIds[guest], visit.id, lock),
      );
  const [locked] = await ctx.db.batch(statements);
  if (locked!.meta.changes !== 1)
    throw new AppError(409, "payment_started", "This bill changed or a payment is already in progress. Refresh and try again.");
  return { shares: (await loadShares(ctx, visit.id)).map(publicShare) };
}

export async function findShare(ctx: Context, visitId: string, input: Input) {
  const id = text(input, "shareId", { min: 1, max: 64, label: "Guest share" });
  const share = await ctx.db
    .prepare("SELECT * FROM bill_shares WHERE id = ? AND visit_id = ?")
    .bind(id, visitId)
    .first<ShareRow>();
  if (!share) throw new AppError(404, "not_found", "That guest share could not be found.");
  return share;
}

export async function requestSharePayment(ctx: Context, input: Input) {
  const { visit } = await requireGuest(ctx);
  requireOpen(visit);
  const share = await findShare(ctx, visit.id, input);
  const method = oneOf(input, "method", ["cash", "bank"] as const, "Payment method");
  if (method === "bank" && !ctx.settings.BANK_TRANSFER_DETAILS)
    throw new AppError(409, "not_configured", "Bank transfer is not available. Please choose another method.");
  const reference = text(input, "reference", { max: 100, min: method === "bank" ? 1 : 0, label: "Transfer reference" });
  const updated = await ctx.db
    .prepare(
      `UPDATE bill_shares SET method = ?, status = 'requested', reference = ? WHERE id = ? AND status = 'open' AND paid_at IS NULL`,
    )
    .bind(method, reference, share.id)
    .run();
  if (updated.meta.changes !== 1 && !(share.method === method && share.status === "requested"))
    throw new AppError(409, "payment_started", "A payment is already in progress for this share.");
  return { requested: true };
}

/**
 * Requested transfers whose reference was already given for another share. Two guests may honestly share one
 * transfer, so nothing is refused. Staff are told, because an old receipt shown twice looks exactly like this.
 */
export async function reusedReferences(ctx: Context, shares: ShareRow[]) {
  const waiting = shares.filter((share) => share.method === "bank" && share.status === "requested").map((share) => share.id);
  if (!waiting.length) return new Set<string>();
  const plain = (column: string) => `UPPER(REPLACE(REPLACE(REPLACE(${column}, ' ', ''), '-', ''), '/', ''))`;
  const found = await rows<{ id: string }>(
    ctx.db
      .prepare(
        `SELECT s.id FROM bill_shares s WHERE s.id IN (SELECT value FROM json_each(?)) AND EXISTS (
           SELECT 1 FROM bill_shares o WHERE o.id <> s.id AND o.method = 'bank' AND o.status IN ('requested', 'paid')
             AND ${plain("o.reference")} = ${plain("s.reference")})`,
      )
      .bind(JSON.stringify(waiting)),
  );
  return new Set(found.map((row) => row.id));
}

export interface Payment {
  visitId: string;
  shareId: string | null;
  amountPaise: number;
  method: "cash" | "bank" | "razorpay";
  actor: string;
  providerPaymentId?: string;
}

/** What was settled in all, for the staff desk. Only payments since the last count are added up, not all there ever were. */
export const SETTLED = "(SELECT t.amount_paise + (SELECT COALESCE(SUM(s.amount_paise), 0) FROM settlements s WHERE s.rowid > t.through) FROM settled_total t)";
const LAST = "(SELECT MAX(rowid) FROM settlements)";
/** Adds up everything again, in case a row was ever changed by hand or the database was put back from a backup. */
export const RECOUNT = `UPDATE settled_total SET amount_paise = (SELECT COALESCE(SUM(amount_paise), 0) FROM settlements), through = COALESCE(${LAST}, 0)`;

/**
 * Records money once. The settlement row is unique per bill or share, so a repeated confirmation or a
 * replayed provider event writes nothing. The bill, reward and receipt follow in the same transaction. An online
 * payment may also arrive after its checkout was released. It still counts if nobody has asked to pay another way
 * and the bill is the same to the paisa.
 */
export async function settle(ctx: Context, payment: Payment, extra: Statement[] = []) {
  const settlementId = newId();
  const recorded = "EXISTS (SELECT 1 FROM settlements WHERE id = ?)";
  const visit = await ctx.db.prepare("SELECT * FROM visits WHERE id = ?").bind(payment.visitId).first<Visit>();
  if (!visit) throw new AppError(404, "not_found", "That bill could not be found.");
  const statements: Statement[] = [
    payment.shareId
      ? ctx.db
          .prepare(
            `INSERT INTO settlements (id, visit_id, share_id, amount_paise, method, provider_payment_id, confirmed_by, created_at)
             SELECT ?, s.visit_id, s.id, s.amount_paise, ?, ?, ?, ? FROM bill_shares s JOIN visits v ON v.id = s.visit_id
             WHERE s.id = ? AND s.visit_id = ? AND s.paid_at IS NULL AND s.amount_paise = ? AND v.status = 'open'`,
          )
          .bind(settlementId, payment.method, payment.providerPaymentId ?? null, payment.actor, ctx.now, payment.shareId, payment.visitId, payment.amountPaise)
      : ctx.db
          .prepare(
            `INSERT INTO settlements (id, visit_id, amount_paise, method, provider_payment_id, confirmed_by, created_at)
             SELECT ?, v.id, ?, ?, ?, ?, ? FROM visits v
             WHERE v.id = ? AND v.status = 'open' AND (v.payment_method = ? OR (? = 'razorpay' AND v.payment_requested = 0))
               AND NOT EXISTS (SELECT 1 FROM orders WHERE visit_id = v.id AND status NOT IN ('served', 'cancelled'))
               AND v.tip_paise + v.tax_paise + (SELECT COALESCE(SUM(total_paise), 0) FROM orders WHERE visit_id = v.id AND status <> 'cancelled') = ?`,
          )
          .bind(settlementId, payment.amountPaise, payment.method, payment.providerPaymentId ?? null, payment.actor, ctx.now, payment.visitId, payment.method, payment.method, payment.amountPaise),
    ctx.db
      .prepare(`UPDATE bill_shares SET status = 'paid', paid_at = ?, method = ? WHERE id = ? AND ${recorded}`)
      .bind(ctx.now, payment.method, payment.shareId, settlementId),
    ctx.db
      .prepare(
        `UPDATE visits SET status = 'paid', paid_at = ?, payment_requested = 1, payment_method = COALESCE(payment_method, ?) WHERE id = ? AND status = 'open' AND ${recorded}
           AND NOT EXISTS (SELECT 1 FROM bill_shares WHERE visit_id = visits.id AND paid_at IS NULL)`,
      )
      .bind(ctx.now, payment.method, payment.visitId, settlementId),
    ctx.db
      .prepare(
        `INSERT OR IGNORE INTO reward_ledger (visit_id, wallet_hash, food_paise, points, created_at)
         SELECT v.id, m.wallet_hash, f.food, f.food / 10000, ? FROM visits v
         JOIN visit_members m ON m.visit_id = v.id AND m.role = 'host'
         JOIN (SELECT visit_id, SUM(total_paise) AS food FROM orders WHERE status <> 'cancelled' GROUP BY visit_id) f ON f.visit_id = v.id
         WHERE v.id = ? AND v.status = 'paid' AND ${recorded}`,
      )
      .bind(ctx.now, payment.visitId, settlementId),
    ctx.db
      .prepare(
        `INSERT INTO staff_audit (id, actor, action, target, detail, created_at)
         SELECT ?, ?, 'settle', ?, ?, ? WHERE ${recorded}`,
      )
      .bind(newId(), payment.actor, payment.shareId ?? payment.visitId, `${payment.method} ${payment.amountPaise}`, ctx.now, settlementId),
    ...extra,
    ctx.db.prepare(`UPDATE settled_total SET amount_paise = ${SETTLED}, through = ${LAST} WHERE through < ${LAST}`),
  ];
  let settled = false;
  try {
    const [inserted] = await ctx.db.batch(statements);
    settled = inserted!.meta.changes === 1;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  const after = await ctx.db.prepare("SELECT status FROM visits WHERE id = ?").bind(payment.visitId).first<Visit>();
  if (settled && after?.status === "paid") await storeReceipt(ctx, payment.visitId);
  return { settled, billPaid: after?.status === "paid" || after?.status === "closed" };
}

async function buildReceipt(ctx: Context, visitId: string, number: string | null) {
  const visit = (await ctx.db.prepare("SELECT * FROM visits WHERE id = ?").bind(visitId).first<Visit>())!;
  const orders = (await loadOrders(ctx, visitId)).filter((order) => order.status !== "cancelled");
  const lines = await loadLines(ctx, orders.map((order) => order.id));
  const paid = visit.status !== "open";
  const all = orders.flatMap((order) => lines.get(order.id) ?? []);
  const shares = await loadShares(ctx, visitId);
  // One table, one bill: the paper never says who ordered or who paid.
  const shared = visit.shared === 1 || isOn(ctx, "sharedtable");
  return receiptText({
    note: wording(openToGuests(ctx.settings)).receipt,
    number,
    table: visit.table_number,
    at: visit.paid_at ?? ctx.now,
    paid,
    method: visit.payment_method,
    lines: shared
      ? combineLines(all, (line) => line.unit_price_paise, (into, line) => ({ ...into, total_paise: into.total_paise + line.total_paise }))
      : all,
    tipPaise: visit.tip_paise,
    taxPaise: visit.tax_paise,
    shares: shared ? shares.map((share, index) => ({ ...share, name: `Share ${index + 1} of ${shares.length}` })) : shares,
  });
}

/** The receipt is written once, when the bill is settled, and never rebuilt. */
async function storeReceipt(ctx: Context, visitId: string) {
  const number = `OR-${(await sha256(`receipt:${visitId}`)).slice(0, 8).toUpperCase()}`;
  await ctx.db
    .prepare("INSERT OR IGNORE INTO receipts (visit_id, number, body, created_at) VALUES (?, ?, ?, ?)")
    .bind(visitId, number, await buildReceipt(ctx, visitId, number), ctx.now)
    .run();
}

export async function loadReceipt(ctx: Context, guest: Guest) {
  if (guest.visit.status !== "paid") return buildReceipt(ctx, guest.visit.id, null);
  const find = () =>
    ctx.db.prepare("SELECT body FROM receipts WHERE visit_id = ?").bind(guest.visit.id).first<{ body: string }>();
  const stored = await find();
  if (stored) return stored.body;
  await storeReceipt(ctx, guest.visit.id);
  return (await find())!.body;
}

export async function emailReceipt(ctx: Context, address: string) {
  const guest = await requireGuest(ctx);
  if (!emailEnabled(ctx.settings)) throw new AppError(409, "not_configured", "Email receipts are not available.");
  if (guest.visit.status !== "paid")
    throw new AppError(409, "bill_unpaid", "Your receipt can be emailed once the bill is settled.");
  await limit(ctx, `email:${guest.visit.id}`, 5, 3600);
  try {
    await sendEmail(ctx, {
      to: address,
      subject: "Your Orchid Restaurant receipt",
      text: await loadReceipt(ctx, guest),
      key: `receipt-${guest.visit.id}-${(await sha256(address)).slice(0, 16)}`,
    });
  } catch {
    throw new AppError(502, "email_failed", "The receipt could not be emailed. Your payment is not affected. Try again or download it.");
  }
  return { sent: true };
}

/** Staff confirm cash for a whole bill. */
export async function confirmCash(ctx: Context, actor: string, input: Input) {
  const id = text(input, "sessionId", { min: 1, max: 64, label: "Bill" });
  const visit = await ctx.db.prepare("SELECT * FROM visits WHERE id = ?").bind(id).first<Visit>();
  if (!visit) throw new AppError(404, "not_found", "That bill could not be found.");
  if (visit.status !== "open") return { paid: true };
  if (!visit.payment_requested || visit.payment_method !== "cash")
    throw new AppError(409, "no_cash_request", "This guest has not asked to pay the whole bill in cash.");
  const { food, allServed } = await billTotals(ctx, visit);
  if (!allServed) throw new AppError(409, "not_served", "Serve every active order before confirming payment.");
  const amountPaise = food + visit.tax_paise + visit.tip_paise;
  const result = await settle(ctx, { visitId: id, shareId: null, amountPaise, method: "cash", actor });
  if (!result.billPaid) throw new AppError(409, "bill_changed", "The bill changed. Refresh and check the total again.");
  return { paid: true };
}

/** Staff confirm one guest's cash or bank transfer. */
export async function confirmShare(ctx: Context, actor: string, input: Input) {
  const id = text(input, "shareId", { min: 1, max: 64, label: "Guest share" });
  const find = () => ctx.db.prepare("SELECT * FROM bill_shares WHERE id = ?").bind(id).first<ShareRow>();
  // A late online payment can arrive while staff hold the guest's cash. Saying "confirmed" would keep both.
  const paid = (settled: ShareRow) => {
    if (settled.method === "razorpay")
      throw new AppError(409, "paid_online", "This share was already paid online. Do not collect it again.");
    return { paid: true };
  };
  const share = await find();
  if (!share) throw new AppError(404, "not_found", "That guest share could not be found.");
  if (share.paid_at) return paid(share);
  if (share.status !== "requested" || (share.method !== "cash" && share.method !== "bank"))
    throw new AppError(409, "no_request", "This guest has not asked staff to confirm a payment.");
  await settle(ctx, { visitId: share.visit_id, shareId: id, amountPaise: share.amount_paise, method: share.method, actor });
  return paid((await find())!);
}

/**
 * For guests who left without paying. The table is free for the next guests at once. The bill is not written off: it
 * waits under Payments as a request for cash until somebody pays it, and nobody can order on it any more. Shares that
 * nobody asked to pay become cash too, so staff can confirm each one.
 */
export async function guestsLeft(ctx: Context, actor: string, input: Input) {
  const id = text(input, "sessionId", { min: 1, max: 64, label: "Bill" });
  const [freed] = await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE visits SET left_at = COALESCE(left_at, ?), payment_requested = 1, payment_method = COALESCE(payment_method, 'cash')
         WHERE id = ? AND status = 'open' AND (left_at IS NULL OR payment_requested = 0 OR EXISTS (SELECT 1 FROM bill_shares WHERE visit_id = visits.id AND status = 'open'))
           AND EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status <> 'cancelled')`,
      )
      .bind(ctx.now, id),
    record(ctx, actor, "guestsLeft", id),
    ctx.db
      .prepare(
        `UPDATE bill_shares SET method = 'cash', status = 'requested' WHERE visit_id = ? AND status = 'open' AND paid_at IS NULL
           AND EXISTS (SELECT 1 FROM visits WHERE id = bill_shares.visit_id AND status = 'open' AND left_at IS NOT NULL)`,
      )
      .bind(id),
    ctx.db.prepare("DELETE FROM visit_invites WHERE visit_id = ? AND EXISTS (SELECT 1 FROM visits WHERE id = visit_invites.visit_id AND left_at IS NOT NULL)").bind(id),
    ctx.db
      .prepare(
        `UPDATE join_requests SET expires_at = ? WHERE visit_id = ? AND status = 'waiting' AND expires_at > ?
           AND EXISTS (SELECT 1 FROM visits WHERE id = join_requests.visit_id AND left_at IS NOT NULL)`,
      )
      .bind(ctx.now, id, ctx.now),
  ]);
  if (freed!.meta.changes === 1) return { freed: true };
  const visit = await ctx.db.prepare("SELECT * FROM visits WHERE id = ?").bind(id).first<Visit>();
  if (!visit) throw new AppError(404, "not_found", "That bill could not be found.");
  if (visit.status !== "open" || visit.left_at !== null) return { freed: true };
  throw new AppError(409, "nothing_to_pay", "Nobody ordered on this bill. Close the guest session instead.");
}

/**
 * Takes back a request for the bill, so the table can order again. Only while nobody has paid or said they have paid,
 * and no online checkout was ever opened for a share. Separate balances are removed and can be made again later.
 * Guests who were taken for gone get their table back, unless somebody else sits there by now.
 */
export async function reopenBill(ctx: Context, actor: string, input: Input) {
  const id = text(input, "sessionId", { min: 1, max: 64, label: "Bill" });
  const unlocked = "EXISTS (SELECT 1 FROM visits WHERE id = ? AND status = 'open' AND payment_requested = 0)";
  const [reopened] = await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE visits SET payment_requested = 0, payment_method = NULL, tip_paise = 0, split_count = 1, split_lock = NULL, left_at = NULL
         WHERE id = ? AND status = 'open' AND payment_requested = 1 AND payment_method IN ('cash', 'split')
           AND (left_at IS NULL OR NOT EXISTS (SELECT 1 FROM visits n WHERE n.table_number = visits.table_number AND n.id <> visits.id AND n.status = 'open' AND n.left_at IS NULL))
           AND NOT EXISTS (SELECT 1 FROM bill_shares WHERE visit_id = visits.id AND status <> 'open')
           AND NOT EXISTS (SELECT 1 FROM payment_orders WHERE visit_id = visits.id AND (share_id IS NOT NULL OR status IN ('opening', 'created')))`,
      )
      .bind(id),
    record(ctx, actor, "reopenBill", id),
    ctx.db.prepare(`DELETE FROM share_lines WHERE share_id IN (SELECT id FROM bill_shares WHERE visit_id = ?) AND ${unlocked}`).bind(id, id),
    ctx.db.prepare(`DELETE FROM bill_shares WHERE visit_id = ? AND ${unlocked}`).bind(id, id),
  ]);
  if (reopened!.meta.changes === 1) return { reopened: true };
  const visit = await ctx.db.prepare("SELECT * FROM visits WHERE id = ?").bind(id).first<Visit>();
  if (!visit) throw new AppError(404, "not_found", "That bill could not be found.");
  if (visit.status === "open" && !visit.payment_requested && visit.left_at === null) return { reopened: true };
  if (visit.status === "open" && visit.left_at !== null)
    throw new AppError(409, "table_taken", "Other guests may already be at this table, or a payment has started, so this bill cannot be opened for new orders.");
  throw new AppError(409, "payment_started", "A payment has already started for this bill, so it cannot be opened for new orders.");
}

/** Closes a settled or empty visit and removes every phone's access to it. */
export async function closeVisit(ctx: Context, actor: string, input: Input) {
  const id = text(input, "sessionId", { min: 1, max: 64, label: "Guest session" });
  const [closed] = await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE visits SET status = 'closed', closed_at = ? WHERE id = ? AND (status = 'paid' OR (status = 'open'
           AND NOT EXISTS (SELECT 1 FROM orders WHERE visit_id = visits.id AND status <> 'cancelled')))`,
      )
      .bind(ctx.now, id),
    record(ctx, actor, "closeVisit", id),
    ctx.db
      .prepare(
        `UPDATE visit_members SET revoked_at = ? WHERE visit_id = ? AND revoked_at IS NULL
           AND EXISTS (SELECT 1 FROM visits WHERE id = visit_members.visit_id AND status = 'closed')`,
      )
      .bind(ctx.now, id),
    ctx.db
      .prepare(
        `UPDATE service_requests SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE visit_id = ? AND status = 'open'
           AND EXISTS (SELECT 1 FROM visits WHERE id = service_requests.visit_id AND status = 'closed')`,
      )
      .bind(ctx.now, actor, id),
    ctx.db
      .prepare("DELETE FROM visit_invites WHERE visit_id = ? AND EXISTS (SELECT 1 FROM visits WHERE id = visit_invites.visit_id AND status = 'closed')")
      .bind(id),
  ]);
  if (closed!.meta.changes === 1) return { closed: true };
  const visit = await ctx.db.prepare("SELECT status FROM visits WHERE id = ?").bind(id).first<Visit>();
  if (!visit) throw new AppError(404, "not_found", "That guest session could not be found.");
  if (visit.status === "closed") return { closed: true };
  throw new AppError(409, "bill_unpaid", "Settle this bill before closing the guest session.");
}
