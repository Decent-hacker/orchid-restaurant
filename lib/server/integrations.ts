import { AppError, type Context, type Settings } from "./context";
import { hmac, sameSecret, sha256 } from "./crypto";
import { limit } from "./limits";
import { isProduction } from "./security";

/**
 * Online payment stays off until every key is present. Live keys also need production, the bot challenge
 * and a written approval flag, so a staging copy can never collect money. Test keys work everywhere except
 * production, where a published test card number would mark a real bill as paid. The webhook secret is the only
 * proof that a payment is real, and its owner makes it up, so one short enough to guess counts as missing.
 */
export function paymentMode(settings: Settings): "off" | "test" | "live" {
  if (!settings.RAZORPAY_KEY_ID || !settings.RAZORPAY_KEY_SECRET || (settings.RAZORPAY_WEBHOOK_SECRET ?? "").length < 16) return "off";
  if (settings.RAZORPAY_KEY_ID.startsWith("rzp_test_")) return isProduction(settings) ? "off" : "test";
  const approved = settings.ENVIRONMENT === "production" && settings.LIVE_PAYMENTS_APPROVED === "yes";
  return settings.RAZORPAY_KEY_ID.startsWith("rzp_live_") &&
    approved &&
    settings.TURNSTILE_SITE_KEY &&
    settings.TURNSTILE_SECRET_KEY
    ? "live"
    : "off";
}

export const challengeKey = (settings: Settings) =>
  settings.TURNSTILE_SITE_KEY && settings.TURNSTILE_SECRET_KEY ? settings.TURNSTILE_SITE_KEY : null;
/**
 * Whether strangers may book a table or join the waitlist online. Both work from anywhere, so a program could fill every
 * table for weeks. The live site therefore keeps them closed until the bot check is set up.
 */
export const formsOpen = (settings: Settings) => !isProduction(settings) || challengeKey(settings) !== null;
export const emailEnabled = (settings: Settings) => Boolean(settings.RESEND_API_KEY && settings.RECEIPT_FROM);

/**
 * How a guest's mobile number is checked: by text message, on screen for a test copy, or not at all. Production
 * without a text message service answers "off", which refuses guests instead of letting them in unchecked.
 */
export function phoneCheck(settings: Settings): "sms" | "test" | "off" {
  if (settings.MSG91_AUTH_KEY && settings.MSG91_TEMPLATE_ID) return "sms";
  return isProduction(settings) ? "off" : "test";
}

/** One text message with the code. MSG91 answers a wrong template or number with status 200, so the body decides. */
export async function sendPhoneCode(ctx: Context, mobile: string, code: string, minutes: number) {
  const query = new URLSearchParams({ template_id: ctx.settings.MSG91_TEMPLATE_ID!, mobile, otp: code, otp_expiry: String(minutes) });
  let sent = false;
  try {
    const response = await ctx.fetch(`https://control.msg91.com/api/v5/otp?${query}`, {
      method: "POST",
      headers: { authkey: ctx.settings.MSG91_AUTH_KEY!, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(10_000),
    });
    sent = response.ok && ((await response.json()) as { type?: string }).type === "success";
  } catch {
    // Answered below like any other refusal.
  }
  if (!sent) throw new AppError(502, "code_not_sent", "The code could not be sent. Check the number and try again, or ask the team to seat you.");
}

const providerDown = () =>
  new AppError(502, "provider_unavailable", "The payment provider did not respond. Nothing was charged. Please try again.");

async function razorpay<T>(ctx: Context, path: string, body?: Record<string, unknown>): Promise<T> {
  const credentials = btoa(`${ctx.settings.RAZORPAY_KEY_ID}:${ctx.settings.RAZORPAY_KEY_SECRET}`);
  let response: Response;
  try {
    response = await ctx.fetch(`https://api.razorpay.com/v1/${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Basic ${credentials}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw providerDown();
  }
  if (!response.ok) throw providerDown();
  return (await response.json()) as T;
}

export interface ProviderPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
}

export const createProviderOrder = (ctx: Context, amountPaise: number, receipt: string) =>
  razorpay<{ id: string; amount: number; currency: string }>(ctx, "orders", {
    amount: amountPaise,
    currency: "INR",
    receipt,
  });

export const listProviderPayments = async (ctx: Context, providerOrderId: string) =>
  (await razorpay<{ items: ProviderPayment[] }>(ctx, `orders/${encodeURIComponent(providerOrderId)}/payments`)).items;

export const checkoutSignatureValid = async (ctx: Context, orderId: string, paymentId: string, signature: string) =>
  sameSecret(await hmac(ctx.settings.RAZORPAY_KEY_SECRET!, `${orderId}|${paymentId}`), signature);

/** The signature covers the exact bytes received, so the body is checked before it is parsed. */
export const webhookSignatureValid = async (ctx: Context, rawBody: string, signature: string) =>
  sameSecret(await hmac(ctx.settings.RAZORPAY_WEBHOOK_SECRET!, rawBody), signature);

/** Validates the bot check with Cloudflare. The token must be for this site and this action, and works once. */
export async function requireHuman(ctx: Context, token: unknown, action: "checkout" | "booking" | "waitlist") {
  if (!challengeKey(ctx.settings) && formsOpen(ctx.settings)) return;
  const what = action === "checkout" ? "Checkout verification" : "The security check";
  const refused = new AppError(403, "challenge_failed", `${what} failed. Please try again.`);
  if (!challengeKey(ctx.settings) || typeof token !== "string" || !token || token.length > 2048) throw refused;
  let result: { success?: boolean; hostname?: string; action?: string };
  try {
    const response = await ctx.fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: ctx.settings.TURNSTILE_SECRET_KEY, response: token, remoteip: ctx.ip }),
      signal: AbortSignal.timeout(10_000),
    });
    result = (await response.json()) as typeof result;
  } catch {
    throw refused;
  }
  if (!result.success || result.hostname !== ctx.hostname || result.action !== action) throw refused;
}

/** Sends one message. The idempotency key stops a retry from delivering it twice, and no address can be flooded. */
export async function sendEmail(ctx: Context, message: { to: string; subject: string; text: string; key: string }) {
  await limit(ctx, `email-to:${await sha256(message.to.toLowerCase())}`, 6, 24 * 3600);
  const response = await ctx.fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ctx.settings.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": message.key,
    },
    body: JSON.stringify({
      from: ctx.settings.RECEIPT_FROM,
      to: [message.to],
      subject: message.subject,
      text: message.text,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("email_refused");
}
