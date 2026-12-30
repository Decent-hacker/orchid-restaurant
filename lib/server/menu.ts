import type { MenuItem } from "../shared/types";
import { AppError, type Context, rows } from "./context";
import { enabledFeatures } from "./features";
import { type Input, paise, text } from "./input";
import { openToGuests } from "./security";
import catalog from "../../data/catalog.json";

export interface Dish {
  id: string;
  name: string;
  category: string;
  section: string;
  description: string;
  station: string;
  spice: string;
  veg: boolean;
  pricePaise: number;
  halfPricePaise: number | null;
  available: boolean;
  addon: { menuId: string; pricePaise: number } | null;
  image: string | null;
  imageLabel: string | null;
  imageSourceUrl: string | null;
  allergens: string[];
  dietaryNote: string | null;
  source: { url: string; label: string } | null;
}

interface DishRow {
  id: string;
  name: string;
  category: string;
  section: string;
  description: string;
  station: string;
  spice: string;
  veg: number;
  price: number;
  half: number | null;
  available: number;
  addon: string | null;
  addon_price: number | null;
  image: string | null;
  image_label: string | null;
  image_source_url: string | null;
  allergens: string;
  dietary_note: string | null;
  source_url: string | null;
  source_label: string | null;
}

const SELECT = `
  SELECT d.id, d.name, d.category, d.section, d.description, d.station, d.spice, d.veg,
         COALESCE(o.price_paise, d.price_paise) AS price,
         CASE WHEN o.dish_id IS NULL THEN d.half_price_paise ELSE o.half_price_paise END AS half,
         COALESCE(o.available, 1) AS available,
         o.addon_dish_id AS addon, o.addon_price_paise AS addon_price,
         d.image, d.image_label, d.image_source_url, d.allergens, d.dietary_note,
         r.source_url, r.source_label
  FROM dishes d
  LEFT JOIN dish_overrides o ON o.dish_id = d.id
  LEFT JOIN price_references r ON r.dish_id = d.id AND r.imported_at = d.imported_at`;

const toDish = (row: DishRow): Dish => ({
  id: row.id,
  name: row.name,
  category: row.category,
  section: row.section,
  description: row.description,
  station: row.station,
  spice: row.spice,
  veg: row.veg === 1,
  pricePaise: row.price,
  halfPricePaise: row.half,
  available: row.available === 1,
  addon: row.addon && row.addon_price ? { menuId: row.addon, pricePaise: row.addon_price } : null,
  image: row.image,
  imageLabel: row.image_label,
  imageSourceUrl: row.image_source_url,
  allergens: JSON.parse(row.allergens) as string[],
  dietaryNote: row.dietary_note,
  source: row.source_url && row.source_label ? { url: row.source_url, label: row.source_label } : null,
});

export async function loadMenu(ctx: Context) {
  return (await rows<DishRow>(ctx.db.prepare(`${SELECT} ORDER BY d.position`))).map(toDish);
}

/** Only the dishes an order names, read fresh so price and availability are current. */
export async function loadDishes(ctx: Context, ids: string[]) {
  const wanted = JSON.stringify([...new Set(ids)]);
  const found = await rows<DishRow>(
    ctx.db.prepare(`${SELECT} WHERE d.id IN (SELECT value FROM json_each(?))`).bind(wanted),
  );
  return new Map(found.map((row) => [row.id, toDish(row)]));
}

export const publicDish = (dish: Dish): MenuItem => ({
  id: dish.id,
  name: dish.name,
  category: dish.category,
  section: dish.section,
  description: dish.description,
  price: dish.pricePaise / 100,
  halfPrice: dish.halfPricePaise === null ? null : dish.halfPricePaise / 100,
  image: dish.image,
  imageLabel: dish.imageLabel,
  imageSourceUrl: dish.imageSourceUrl,
  veg: dish.veg,
  allergens: dish.allergens,
  spice: dish.spice,
  station: dish.station,
  available: dish.available,
  addon: dish.addon ? { menuId: dish.addon.menuId, price: dish.addon.pricePaise / 100 } : null,
  source: dish.source,
  dietaryNote: dish.dietaryNote,
});

export async function menuResponse(ctx: Context) {
  return { items: (await loadMenu(ctx)).map(publicDish), demonstration: !openToGuests(ctx.settings), source: catalog.source, features: enabledFeatures(ctx) };
}

export async function updateDish(ctx: Context, actor: string, input: Input) {
  const id = text(input, "menuId", { max: 200, min: 1, label: "Dish" });
  const price = paise(input.price, { min: 1, max: 50_000, label: "Listed price" });
  const half =
    input.halfPrice === null || input.halfPrice === undefined
      ? null
      : paise(input.halfPrice, { min: 1, max: 50_000, label: "Half portion price" });
  if (typeof input.available !== "boolean") throw new AppError(400, "invalid_input", "Availability is not valid.");
  if (half !== null && half >= price)
    throw new AppError(400, "invalid_input", "The half portion must cost less than the listed serving.");
  let addon: { menuId: string; price: number } | null = null;
  if (input.addon !== null && input.addon !== undefined) {
    const value = input.addon as Input;
    addon = {
      menuId: text(value, "menuId", { max: 200, min: 1, label: "Meal add-on" }),
      price: paise(value.price, { min: 1, max: 50_000, label: "Add-on price" }),
    };
    if (addon.menuId === id) throw new AppError(400, "invalid_input", "A dish cannot be its own add-on.");
  }
  const dishes = await loadDishes(ctx, addon ? [id, addon.menuId] : [id]);
  if (!dishes.has(id)) throw new AppError(404, "not_found", "That dish is no longer on the menu.");
  if (addon && !dishes.get(addon.menuId)?.available)
    throw new AppError(400, "invalid_input", "Choose an available dish as the add-on.");
  await ctx.db.batch([
    ctx.db
      .prepare(
        `INSERT INTO dish_overrides (dish_id, price_paise, half_price_paise, available, addon_dish_id, addon_price_paise, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (dish_id) DO UPDATE SET price_paise = excluded.price_paise, half_price_paise = excluded.half_price_paise,
           available = excluded.available, addon_dish_id = excluded.addon_dish_id,
           addon_price_paise = excluded.addon_price_paise, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .bind(id, price, half, input.available ? 1 : 0, addon?.menuId ?? null, addon?.price ?? null, ctx.now, actor),
    ctx.db
      .prepare("INSERT INTO staff_audit (id, actor, action, target, detail, created_at) VALUES (?, ?, 'menuUpdate', ?, ?, ?)")
      .bind(crypto.randomUUID(), actor, id, JSON.stringify({ price, half, available: input.available, addon }), ctx.now),
  ]);
  return { items: (await loadMenu(ctx)).map(publicDish) };
}
