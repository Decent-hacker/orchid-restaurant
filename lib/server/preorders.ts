import { todayInKolkata } from "../shared/booking";
import type { Preorder, PreorderStatus, StaffPreorder } from "../shared/operations";
import type { Portion } from "../shared/types";
import { staffBooking } from "./arrivals";
import { record } from "./audit";
import { AppError, type Context, rows } from "./context";
import { newId } from "./crypto";
import { type Input, integer, oneOf, text } from "./input";
import { limit } from "./limits";
import { loadDishes } from "./menu";
import { priceItems, readItems } from "./orders";
import { findBooking, loadPolicy, requireChangeable, type ReservationRow } from "./reservations";

interface PreorderRow {
  reservation_id: string;
  status: PreorderStatus;
  staff_note: string;
  revision: number;
}
interface LineRow {
  reservation_id: string;
  dish_id: string;
  name: string;
  portion: Portion;
  spice: string;
  note: string;
  quantity: number;
  unit_price_paise: number;
}

async function loadLines(ctx: Context, ids: string[]) {
  const found = await rows<LineRow>(
    ctx.db
      .prepare("SELECT * FROM preorder_lines WHERE reservation_id IN (SELECT value FROM json_each(?)) ORDER BY reservation_id, position")
      .bind(JSON.stringify(ids)),
  );
  return Map.groupBy(found, (line) => line.reservation_id);
}

const publicPreorder = (row: PreorderRow, lines: LineRow[] = []): Preorder => ({
  status: row.status,
  staffNote: row.staff_note,
  revision: row.revision,
  lines: lines.map((line) => ({
    menuId: line.dish_id,
    name: line.name,
    portion: line.portion,
    spice: line.spice,
    note: line.note,
    quantity: line.quantity,
    unitPrice: line.unit_price_paise / 100,
  })),
});

async function load(ctx: Context, id: string) {
  const row = await ctx.db.prepare("SELECT * FROM preorders WHERE reservation_id = ?").bind(id).first<PreorderRow>();
  return row ? publicPreorder(row, (await loadLines(ctx, [id])).get(id)) : null;
}

export const guestPreorder = async (ctx: Context, input: Input) => ({ preorder: await load(ctx, (await findBooking(ctx, input)).id) });

/** Saves or replaces the guest's choice. Prices are references: nothing is charged and nothing reaches the kitchen. */
export async function savePreorder(ctx: Context, input: Input) {
  const booking = await findBooking(ctx, input);
  requireChangeable(ctx, (await loadPolicy(ctx)).policy, booking);
  await limit(ctx, `preorder:${booking.id}`, 20, 3600);
  const lines = await priceItems(ctx, readItems(input.items));
  const saveId = newId();
  const mine = "EXISTS (SELECT 1 FROM preorders WHERE reservation_id = ? AND save_id = ?)";
  const [saved] = await ctx.db.batch([
    ctx.db
      .prepare(
        `INSERT INTO preorders (reservation_id, status, save_id, created_at, updated_at)
         SELECT id, 'submitted', ?, ?, ? FROM reservations WHERE id = ? AND status IN ('pending', 'confirmed')
         ON CONFLICT (reservation_id) DO UPDATE SET status = 'submitted', staff_note = '', save_id = excluded.save_id,
           revision = revision + 1, updated_at = excluded.updated_at WHERE preorders.status IN ('submitted', 'rejected')`,
      )
      .bind(saveId, ctx.now, ctx.now, booking.id),
    ctx.db.prepare(`DELETE FROM preorder_lines WHERE reservation_id = ? AND ${mine}`).bind(booking.id, booking.id, saveId),
    ...lines.map((line, position) =>
      ctx.db
        .prepare(
          `INSERT INTO preorder_lines (reservation_id, position, dish_id, name, portion, spice, note, quantity, unit_price_paise)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${mine}`,
        )
        .bind(booking.id, position, line.dish.id, line.name, line.item.portion, line.spice, line.item.note, line.item.quantity, line.unit, booking.id, saveId),
    ),
  ]);
  if (saved!.meta.changes !== 1)
    throw new AppError(409, "preorder_locked", "The team has already accepted these dishes. Call Orchid on +91 91288 18825 to change them.");
  return { preorder: await load(ctx, booking.id) };
}

/** Approving is a note to the team. It creates no order, no charge and no kitchen ticket. */
export async function reviewPreorder(ctx: Context, actor: string, input: Input) {
  const id = text(input, "id", { min: 1, max: 40, label: "Booking reference" });
  const revision = integer(input, "revision", { min: 1, max: 1_000_000_000, label: "Preorder version" });
  const status = oneOf(input, "status", ["approved", "rejected", "handed-off"] as const, "Decision");
  const note = text(input, "note", { max: 200, label: "Note to the guest", lines: true });
  if (status === "rejected" && !note) throw new AppError(400, "invalid_input", "Tell the guest why the dishes were not accepted.");
  const lines = (await loadLines(ctx, [id])).get(id) ?? [];
  if (status === "approved") {
    // Looked up again, because dishes can sell out between the guest's choice and this decision.
    const menu = await loadDishes(ctx, lines.map((line) => line.dish_id));
    const gone = lines.filter((line) => !menu.get(line.dish_id)?.available || (line.portion === "half" && !menu.get(line.dish_id)?.halfPricePaise));
    if (gone.length)
      throw new AppError(409, "menu_changed", `No longer available: ${gone.map((line) => line.name).join(", ")}. Decline with a note so the guest can choose again.`);
  }
  const [updated] = await ctx.db.batch([
    ctx.db
      .prepare(
        `UPDATE preorders SET status = ?, staff_note = ?, revision = revision + 1, updated_at = ?
         WHERE reservation_id = ? AND revision = ? AND status = ?
           AND EXISTS (SELECT 1 FROM reservations WHERE id = preorders.reservation_id AND status IN ('pending', 'confirmed', 'seated'))`,
      )
      .bind(status, note, ctx.now, id, revision, status === "handed-off" ? "approved" : "submitted"),
    record(ctx, actor, "preorder", id, status),
  ]);
  if (updated!.meta.changes !== 1) throw new AppError(409, "preorder_changed", "This preorder changed in the meantime. Refresh and try again.");
  return { status };
}

export async function staffPreorders(ctx: Context): Promise<StaffPreorder[]> {
  const found = await rows<PreorderRow & { booking: string }>(
    ctx.db
      .prepare(
        `SELECT p.* FROM preorders p JOIN reservations r ON r.id = p.reservation_id
         WHERE p.status IN ('submitted', 'approved') AND r.day >= ? ORDER BY r.day, r.start_minute, r.id LIMIT 100`,
      )
      .bind(todayInKolkata(ctx.now)),
  );
  const ids = found.map((row) => row.reservation_id);
  const [lines, bookings] = await Promise.all([
    loadLines(ctx, ids),
    rows<ReservationRow>(ctx.db.prepare("SELECT * FROM reservations WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids))),
  ]);
  const byId = new Map(bookings.map((row) => [row.id, staffBooking(ctx, row)]));
  return found.map((row) => ({ ...publicPreorder(row, lines.get(row.reservation_id)), booking: byId.get(row.reservation_id)! }));
}
