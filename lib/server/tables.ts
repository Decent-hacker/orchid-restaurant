import { TABLE_COUNT, TABLES } from "../shared/tables";
import { AppError, type Context, rows } from "./context";
import { newCode, newId, sameSecret } from "./crypto";
import { type Input, integer, text } from "./input";
import { limit } from "./limits";

export const readTable = (input: Input) => integer(input, "table", { min: 1, max: TABLE_COUNT, label: "Table number" });

const card = (ctx: Context, table: number) =>
  ctx.db.prepare("SELECT code, changed_at FROM table_codes WHERE table_number = ?").bind(table).first<{ code: string; changed_at: number }>();

/** Every table's secret, for staff to print. Missing ones are made here, so a new installation needs no setup. */
export async function tableCodes(ctx: Context): Promise<Record<number, string>> {
  const load = () => rows<{ table_number: number; code: string }>(ctx.db.prepare("SELECT table_number, code FROM table_codes"));
  let found = await load();
  if (found.length < TABLE_COUNT) {
    await ctx.db.batch(
      TABLES.map((table) =>
        ctx.db.prepare("INSERT OR IGNORE INTO table_codes (table_number, code, changed_at) VALUES (?, ?, ?)").bind(table, newCode(8), ctx.now),
      ),
    );
    found = await load();
  }
  return Object.fromEntries(found.map((row) => [row.table_number, row.code]));
}

/**
 * Lets a guest open a bill only with the secret from the card on that table.
 *
 * Only wrong codes are counted against a network. Everybody in the room shares one address, so one person's
 * guesses must never stop the others from sitting down. The codes are far too long to find by guessing.
 */
export async function requireTableCode(ctx: Context, table: number, input: Input) {
  const code = text(input, "tableCode", { max: 20, label: "Table code" }).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!code) throw new AppError(403, "table_code_needed", "Scan the QR code on your table, or type the table code printed on its card.");
  const row = await card(ctx, table);
  if (!row || !(await sameSecret(code, row.code))) {
    await limit(ctx, `table-code:${ctx.network}`, 30, 600);
    throw new AppError(403, "table_code_not_valid", `That code is not valid for table ${table}. Scan the QR code on your table again, or ask the team.`);
  }
}

/**
 * Counts what a photographed card or a passed-on invite could be misused for: new bills, and codes sent to phones.
 * Every table has its own count, so one table never uses up what the others need. A new card starts a new count.
 */
export async function limitTable(ctx: Context, table: number, what: string, max: number, seconds: number, message?: string) {
  await limit(ctx, `${what}:${table}:${(await card(ctx, table))?.changed_at ?? 0}`, max, seconds, message);
}

/** For a card that was photographed or lost. Guests who are already seated keep their bill. */
export async function changeTableCode(ctx: Context, actor: string, input: Input) {
  const table = readTable(input);
  await ctx.db.batch([
    ctx.db
      .prepare(
        `INSERT INTO table_codes (table_number, code, changed_at) VALUES (?, ?, ?)
         ON CONFLICT (table_number) DO UPDATE SET code = excluded.code, changed_at = MAX(excluded.changed_at, changed_at + 1)`,
      )
      .bind(table, newCode(8), ctx.now),
    ctx.db
      .prepare("INSERT INTO staff_audit (id, actor, action, target, created_at) VALUES (?, ?, 'tableCodeChange', ?, ?)")
      .bind(newId(), actor, `table:${table}`, ctx.now),
  ]);
  return { changed: true };
}
