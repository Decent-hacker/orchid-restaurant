import type { OrderItem, OrderStatus, Portion } from "../shared/types";
import { AppError, type Context, isUniqueViolation, rows } from "./context";
import { newId, sha256 } from "./crypto";
import { requireGuest, requireOpen } from "./guests";
import { type Input, integer, oneOf, text } from "./input";
import { limit } from "./limits";
import { loadDishes } from "./menu";

export interface OrderRow {
  id: string;
  visit_id: string;
  member_id: string;
  table_number: number;
  status: OrderStatus;
  total_paise: number;
  estimated_ready_at: number | null;
  created_at: number;
  updated_at: number;
}
export interface LineRow {
  id: string;
  order_id: string;
  dish_id: string;
  name: string;
  station: string;
  portion: Portion;
  spice: string;
  note: string;
  quantity: number;
  unit_price_paise: number;
  total_paise: number;
}

const placed = (id: string, status: string, totalPaise: number) => ({ order: { id, status, total: totalPaise / 100 } });

const changed = (message: string) => new AppError(409, "menu_changed", message);

/** Checks the shape of a list of dishes. Shared by orders and preorders. */
export function readItems(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 40)
    throw new AppError(400, "invalid_input", "Add between 1 and 40 different dishes to an order.");
  return (value as unknown[]).map((entry) => {
    if (!entry || typeof entry !== "object") throw new AppError(400, "invalid_input", "That order is not valid.");
    const item = entry as Input;
    return {
      menuId: text(item, "menuId", { min: 1, max: 200, label: "Dish" }),
      quantity: integer(item, "quantity", { min: 1, max: 20, label: "Quantity" }),
      portion: oneOf(item, "portion", ["full", "half"] as const, "Portion"),
      spice: oneOf(item, "spice", ["mild", "medium", "hot"] as const, "Spice level"),
      note: text(item, "note", { max: 200, label: "Preparation note", lines: true }),
      addOn: item.addOn === true,
    };
  });
}

/** Looks every dish up again and prices it from the menu. Refuses anything that is no longer available. */
export async function priceItems(ctx: Context, items: ReturnType<typeof readItems>) {
  const dishes = await loadDishes(ctx, items.map((item) => item.menuId));
  const addOns = await loadDishes(
    ctx,
    items.flatMap((item) => (item.addOn ? [dishes.get(item.menuId)?.addon?.menuId ?? ""] : [])).filter(Boolean),
  );
  return items.map((item) => {
    const dish = dishes.get(item.menuId);
    if (!dish) throw changed("A dish in your order is no longer on the menu. Please review your order.");
    if (!dish.available) throw changed(`${dish.name} is not available right now. Please review your order.`);
    const base = item.portion === "half" ? dish.halfPricePaise : dish.pricePaise;
    if (base === null) throw changed(`${dish.name} no longer has a half portion. Please review your order.`);
    const addOn = item.addOn ? addOns.get(dish.addon?.menuId ?? "") : null;
    if (item.addOn && (!dish.addon || !addOn?.available))
      throw changed(`The pairing for ${dish.name} is not available right now. Please review your order.`);
    const unit = base + (addOn ? dish.addon!.pricePaise : 0);
    return {
      id: newId(),
      dish,
      item,
      addOn: addOn ?? null,
      name: dish.name + (addOn ? ` + ${addOn.name}` : ""),
      spice: dish.spice === "None" ? "none" : item.spice,
      unit,
      total: unit * item.quantity,
    };
  });
}

/**
 * Stores one order. The retry key makes a second tap or a resend after a lost reply return the first order.
 * Prices always come from the menu tables. The page only sends the total it showed, so a price change since
 * then stops the order for review instead of surprising the guest.
 */
export async function placeOrder(ctx: Context, input: Input) {
  const guest = await requireGuest(ctx);
  const { visit } = guest;
  const key = text(input, "idempotencyKey", { min: 8, max: 64, label: "Order reference" });
  const items = readItems(input.items);
  const requestHash = await sha256(JSON.stringify(items));

  const previous = async () => {
    const order = await ctx.db
      .prepare("SELECT id, status, total_paise, request_hash FROM orders WHERE visit_id = ? AND idempotency_key = ?")
      .bind(visit.id, key)
      .first<{ id: string; status: string; total_paise: number; request_hash: string }>();
    if (order && order.request_hash !== requestHash)
      throw new AppError(409, "key_reused", "This order was already sent with different dishes. Please try again.");
    return order ? placed(order.id, order.status, order.total_paise) : null;
  };
  // Checked before the bill state, so a retry still succeeds after the bill has been requested.
  const repeated = await previous();
  if (repeated) return repeated;

  requireOpen(visit);
  await limit(ctx, `order:${guest.memberId}`, 30, 600);
  const lines = await priceItems(ctx, items);
  const total = lines.reduce((sum, line) => sum + line.total, 0);
  if (typeof input.expectedTotal === "number" && Math.round(input.expectedTotal * 100) !== total)
    throw changed("Some prices have changed. Your order has been updated. Please review it and send it again.");

  const orderId = newId();
  const statements = [
    ctx.db
      .prepare(
        `INSERT INTO orders (id, visit_id, member_id, total_paise, idempotency_key, request_hash, created_at, updated_at)
         SELECT ?, id, ?, ?, ?, ?, ?, ? FROM visits WHERE id = ? AND status = 'open' AND payment_requested = 0 AND left_at IS NULL`,
      )
      .bind(orderId, guest.memberId, total, key, requestHash, ctx.now, ctx.now, visit.id),
    ...lines.map((line, position) =>
      ctx.db
        .prepare(
          `INSERT INTO order_lines (id, order_id, position, dish_id, name, station, portion, spice, note, quantity, unit_price_paise, addon_dish_id, addon_station, addon_price_paise, total_paise)
           SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM orders WHERE id = ?`,
        )
        .bind(
          line.id,
          position,
          line.dish.id,
          line.name,
          line.dish.station,
          line.item.portion,
          line.spice,
          line.item.note,
          line.item.quantity,
          line.unit,
          line.addOn?.id ?? null,
          line.addOn?.station ?? null,
          line.addOn ? line.dish.addon!.pricePaise : 0,
          line.total,
          orderId,
        ),
    ),
  ];
  try {
    const [created] = await ctx.db.batch(statements);
    if (created!.meta.changes !== 1)
      throw new AppError(409, "bill_requested", "The bill has already been requested. Ask the team to add more dishes.");
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const winner = await previous();
    if (winner) return winner;
    throw error;
  }
  return placed(orderId, "submitted", total);
}

const NEXT: Record<string, string[]> = { submitted: ["cooking", "cancelled"], cooking: ["ready"], ready: ["served"] };

/** Moves an order one step. Repeating a step that already happened succeeds without doing it twice. */
export async function setOrderStatus(ctx: Context, actor: string, input: Input) {
  const id = text(input, "orderId", { min: 1, max: 64, label: "Order" });
  const status = oneOf(input, "status", ["cooking", "ready", "served", "cancelled"] as const, "Order status");
  const eta =
    status === "cooking" && input.etaMinutes !== undefined && input.etaMinutes !== null
      ? integer(input, "etaMinutes", { min: 1, max: 180, label: "Preparation estimate" })
      : null;
  const from = Object.keys(NEXT).find((state) => NEXT[state]!.includes(status))!;
  const statements = [
    ctx.db
      .prepare(
        `UPDATE orders SET status = ?, updated_at = ?, estimated_ready_at = COALESCE(?, estimated_ready_at) WHERE id = ? AND status = ?`,
      )
      .bind(status, ctx.now, eta === null ? null : ctx.now + eta * 60_000, id, from),
    ctx.db
      .prepare(
        `INSERT INTO staff_audit (id, actor, action, target, detail, created_at)
         SELECT ?, ?, 'orderStatus', id, ?, ? FROM orders WHERE id = ? AND status = ? AND updated_at = ? AND changes() = 1`,
      )
      .bind(newId(), actor, `${from} → ${status}`, ctx.now, id, status, ctx.now),
  ];
  if (status === "cooking")
    statements.push(
      ctx.db
        .prepare(
          `INSERT OR IGNORE INTO station_tickets (order_id, station, created_at)
           SELECT o.id, s.station, ? FROM orders o
           JOIN (SELECT order_id, station FROM order_lines UNION SELECT order_id, addon_station FROM order_lines WHERE addon_station IS NOT NULL) s ON s.order_id = o.id
           WHERE o.id = ? AND o.status = 'cooking'`,
        )
        .bind(ctx.now, id),
    );
  if (status === "ready")
    statements.push(
      ctx.db
        .prepare(
          `UPDATE station_tickets SET state = 'ready', ready_at = ? WHERE order_id = ? AND state <> 'ready'
             AND EXISTS (SELECT 1 FROM orders WHERE id = station_tickets.order_id AND status = 'ready')`,
        )
        .bind(ctx.now, id),
    );
  const [moved] = await ctx.db.batch(statements);
  if (moved!.meta.changes === 1) return { status };
  const current = await ctx.db.prepare("SELECT status FROM orders WHERE id = ?").bind(id).first<{ status: string }>();
  if (!current) throw new AppError(404, "not_found", "That order could not be found.");
  if (current.status === status) return { status };
  throw new AppError(409, "order_moved_on", `This order is already ${current.status}. Refresh to see the latest.`);
}

/** Marks one station finished. The order becomes ready only when its last station is. */
export async function setStationReady(ctx: Context, actor: string, input: Input) {
  const id = text(input, "orderId", { min: 1, max: 64, label: "Order" });
  const station = text(input, "station", { min: 1, max: 40, label: "Station" });
  const [ticket, order] = await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE station_tickets SET state = 'ready', ready_at = ? WHERE order_id = ? AND station = ? AND state = 'cooking'
           AND EXISTS (SELECT 1 FROM orders WHERE id = station_tickets.order_id AND status = 'cooking')`,
      )
      .bind(ctx.now, id, station),
    ctx.db
      .prepare(
        `UPDATE orders SET status = 'ready', updated_at = ? WHERE id = ? AND status = 'cooking'
           AND NOT EXISTS (SELECT 1 FROM station_tickets WHERE order_id = orders.id AND state <> 'ready')`,
      )
      .bind(ctx.now, id),
    ctx.db
      .prepare(
        `INSERT INTO staff_audit (id, actor, action, target, detail, created_at)
         SELECT ?, ?, 'stationReady', order_id, station, ? FROM station_tickets WHERE order_id = ? AND station = ? AND ready_at = ?`,
      )
      .bind(newId(), actor, ctx.now, id, station, ctx.now),
  ]);
  if (ticket!.meta.changes !== 1) {
    const known = await ctx.db
      .prepare("SELECT state FROM station_tickets WHERE order_id = ? AND station = ?")
      .bind(id, station)
      .first<{ state: string }>();
    if (known?.state !== "ready")
      throw new AppError(409, "station_not_cooking", "That station has nothing cooking for this order.");
  }
  return { ready: true, orderReady: order!.meta.changes === 1 };
}

export async function loadLines(ctx: Context, orderIds: string[]) {
  const lines = await rows<LineRow>(
    ctx.db
      .prepare("SELECT * FROM order_lines WHERE order_id IN (SELECT value FROM json_each(?)) ORDER BY order_id, position")
      .bind(JSON.stringify(orderIds)),
  );
  const byOrder = new Map<string, LineRow[]>();
  for (const line of lines) byOrder.set(line.order_id, [...(byOrder.get(line.order_id) ?? []), line]);
  return byOrder;
}

export const publicLine = (line: LineRow): OrderItem => ({
  id: line.id,
  menuId: line.dish_id,
  name: line.name,
  quantity: line.quantity,
  portion: line.portion,
  spice: line.spice,
  note: line.note,
  station: line.station,
  unitPrice: line.unit_price_paise / 100,
  total: line.total_paise / 100,
});
