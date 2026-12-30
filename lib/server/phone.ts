import { TABLE_COUNT } from "../shared/tables";
import { AppError, type Context } from "./context";
import { newId, newToken, sameSecret, sha256 } from "./crypto";
import { type Input, text } from "./input";
import { phoneCheck, sendPhoneCode } from "./integrations";
import { limit } from "./limits";

const CODE_MINUTES = 5;
const RESEND_SECONDS = 30;
const TRIES = 5;
const PASS_DAYS = 30;
export const DAY_SECONDS = 24 * 3600;
/** Every text message costs money, so there is a ceiling for one day. All tables together stay below it. */
const CODES_PER_DAY = 1000;
export const CODES_PER_TABLE = Math.floor(CODES_PER_DAY / TABLE_COUNT);
export const NO_MORE_CODES = "Too many codes were sent today. Please ask the team to seat you.";

/** Indian mobile numbers only. Codes to other countries cost more, and paid-for text messages are a known fraud. */
function indianMobile(input: Input) {
  const typed = text(input, "phone", { min: 1, max: 24, label: "Mobile number" }).replace(/[\s().-]/g, "");
  const number = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(typed)?.[1];
  if (!number) throw new AppError(400, "invalid_input", "Enter a 10-digit Indian mobile number.");
  return `91${number}`;
}

const sixDigits = () => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
const hashCode = (id: string, code: string) => sha256(`phone-code:${id}:${code}`);

/**
 * Sends one code. The caller has already proved to be at a table, and that table's own limits have been checked. A new
 * code replaces the last one, and there is a wait between codes, a limit for each number and one for the restaurant.
 */
export async function startPhoneCheck(ctx: Context, input: Input) {
  const mode = phoneCheck(ctx.settings);
  if (mode === "off")
    throw new AppError(503, "phone_check_unavailable", "Mobile numbers cannot be checked right now. Please ask the team to seat you.");
  const phone = indianMobile(input);
  const id = newId();
  const code = sixDigits();
  const [created] = await ctx.db.batch([
    ctx.db
      .prepare(
        `INSERT INTO phone_codes (id, phone, code_hash, created_at, expires_at)
         SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM phone_codes WHERE phone = ? AND created_at > ?)`,
      )
      .bind(id, phone, await hashCode(id, code), ctx.now, ctx.now + CODE_MINUTES * 60_000, phone, ctx.now - RESEND_SECONDS * 1000),
    ctx.db
      .prepare("UPDATE phone_codes SET used_at = ? WHERE phone = ? AND id <> ? AND used_at IS NULL AND changes() = 1")
      .bind(ctx.now, phone, id),
    ctx.db.prepare("DELETE FROM phone_codes WHERE created_at < ?").bind(ctx.now - DAY_SECONDS * 1000),
  ]);
  if (created!.meta.changes !== 1)
    throw new AppError(429, "code_just_sent", `A code was just sent to this number. You can ask for another one after ${RESEND_SECONDS} seconds.`);
  try {
    const number = await sha256(phone);
    await limit(ctx, `phone:${number}`, 5, 1800);
    await limit(ctx, `phone-day:${number}`, 10, DAY_SECONDS, NO_MORE_CODES);
    await limit(ctx, "phone-all", CODES_PER_DAY, DAY_SECONDS, NO_MORE_CODES);
    if (mode === "sms") await sendPhoneCode(ctx, phone, code, CODE_MINUTES);
  } catch (error) {
    // Nothing arrived, so the guest may try again at once.
    await ctx.db.prepare("DELETE FROM phone_codes WHERE id = ?").bind(id).run();
    throw error;
  }
  return { checkId: id, resendIn: RESEND_SECONDS, ...(mode === "test" && { testCode: code }) };
}

/** Checks a code once and gives this browser a pass for the number. A code dies after five wrong tries. */
export async function finishPhoneCheck(ctx: Context, input: Input) {
  const id = text(input, "checkId", { min: 1, max: 64, label: "Code" });
  const code = text(input, "code", { min: 1, max: 12, label: "Code" }).replace(/\D/g, "");
  const row = await ctx.db
    .prepare(
      `UPDATE phone_codes SET attempts = attempts + 1 WHERE id = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?
       RETURNING phone, code_hash, attempts`,
    )
    .bind(id, ctx.now, TRIES)
    .first<{ phone: string; code_hash: string; attempts: number }>();
  const old = () => new AppError(409, "code_expired", "That code no longer works. Ask for a new one.");
  if (!row) throw old();
  if (!(await sameSecret(await hashCode(id, code), row.code_hash))) {
    const left = TRIES - row.attempts;
    throw new AppError(403, "code_wrong", left ? `That code is not correct. You have ${left} ${left === 1 ? "try" : "tries"} left.` : "That code is not correct. Ask for a new one.");
  }
  const used = await ctx.db.prepare("UPDATE phone_codes SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(ctx.now, id).run();
  if (used.meta.changes !== 1) throw old();
  const pass = newToken();
  await ctx.db.batch([
    ctx.db.prepare("INSERT INTO diners (id, phone, created_at) VALUES (?, ?, ?) ON CONFLICT (phone) DO NOTHING").bind(newId(), row.phone, ctx.now),
    ctx.db
      .prepare("INSERT INTO diner_passes (token_hash, diner_id, created_at, expires_at) SELECT ?, id, ?, ? FROM diners WHERE phone = ?")
      .bind(await sha256(`pass:${pass}`), ctx.now, ctx.now + PASS_DAYS * DAY_SECONDS * 1000, row.phone),
    ctx.db.prepare("DELETE FROM diner_passes WHERE expires_at < ?").bind(ctx.now),
  ]);
  return { pass, phoneEnd: row.phone.slice(-4) };
}

/** The guest behind the pass this browser holds, or null. */
export async function knownDiner(ctx: Context, input: Input) {
  const pass = input.phonePass;
  if (typeof pass !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(pass)) return null;
  const row = await ctx.db
    .prepare("SELECT diner_id FROM diner_passes WHERE token_hash = ? AND expires_at > ?")
    .bind(await sha256(`pass:${pass}`), ctx.now)
    .first<{ diner_id: string }>();
  return row?.diner_id ?? null;
}
