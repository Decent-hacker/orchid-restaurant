/**
 * The site's security settings in one place.
 *
 *   worker.ts       runs `screen` and `overLimit` before every request, and `seal` on every reply
 *   proxy.ts        gives each page load its own `pagePolicy`
 *   public/_headers repeats SITE_HEADERS for photos and scripts, which never pass through the worker
 *
 * Checks that need the database sit next to the action they protect: http.ts (forged requests), limits.ts
 * (attempts per person), input.ts (cleaning what was typed), guests.ts and staff.ts (who may do what).
 */
import type { Settings } from "./context";

/**
 * Only a copy that says it is for testing is treated as one. A missing or mistyped name counts as production, so a
 * setup mistake closes doors instead of opening them.
 */
export const isProduction = (settings: Settings) => !["development", "test", "staging"].includes(settings.ENVIRONMENT ?? "");

/**
 * Whether the restaurant has agreed in writing that its guests may use this copy. Until then every page says that it is
 * a private test, and search engines are asked not to list it.
 */
export const openToGuests = (settings: Settings) => settings.ENVIRONMENT === "production" && settings.GUEST_USE_APPROVED === "yes";

const RAZORPAY = '"https://checkout.razorpay.com" "https://api.razorpay.com"';
export const SITE_HEADERS: Record<string, string> = {
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  // Payment windows open as popups, so they must stay able to report back.
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Permissions-Policy": `camera=(), microphone=(), geolocation=(), usb=(), payment=(self ${RAZORPAY})`,
};

/** For everything that is not a page. Replies are data, so nothing in them may load, run or be framed. */
const DATA_POLICY = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** What a page may load. Only our own scripts, this load's nonce, and the two checkout providers can run. */
export function pagePolicy(nonce: string, development: boolean) {
  // React's development tools need eval. Production never gets it.
  const devEval = development ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src 'self' 'nonce-${nonce}'${devEval} https://checkout.razorpay.com https://challenges.cloudflare.com`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.razorpay.com",
    "connect-src 'self' https://*.razorpay.com https://challenges.cloudflare.com",
    "frame-src https://*.razorpay.com https://challenges.cloudflare.com",
  ].join("; ");
}

const isApi = (request: Request) => new URL(request.url).pathname.startsWith("/api/");

function refusal(request: Request, status: number, code: string, message: string, headers: Record<string, string> = {}) {
  const api = isApi(request);
  return new Response(api ? JSON.stringify({ error: message, code }) : message, {
    status,
    headers: { "Content-Type": api ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

/**
 * Turns away what no guest, staff member or payment provider ever sends. Pages are only read, never written to,
 * which also keeps strangers away from the framework's own form decoder. The API answers this site alone: no other
 * website is on a list of exceptions, and no reply ever carries a CORS permission. A visit over plain http is sent
 * to https first, so a staff key or a table pass never travels in the open.
 */
export function screen(request: Request, settings: Settings): Response | null {
  const url = new URL(request.url);
  if (url.protocol === "http:" && settings.ENVIRONMENT !== "development" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    url.protocol = "https:";
    return new Response(null, { status: 308, headers: { Location: url.href } });
  }
  const allowed = isApi(request) ? ["GET", "HEAD", "POST"] : ["GET", "HEAD"];
  if (!allowed.includes(request.method)) return refusal(request, 405, "method_not_allowed", "Method not allowed.", { Allow: allowed.join(", ") });
  const origin = request.headers.get("origin");
  if (isApi(request) && origin !== null && origin !== url.origin)
    return refusal(request, 403, "request_refused", "This request could not be verified. Refresh the page and try again.");
  return null;
}

/** Cloudflare's counter, set in wrangler.jsonc. It is shared by every copy of the worker in one location. */
export interface VisitorLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** One ceiling per connection, high enough for a full restaurant on one Wi-Fi. If the counter fails, guests are let in. */
export async function overLimit(request: Request, counter: VisitorLimit | undefined, network: string): Promise<Response | null> {
  const outcome = await counter?.limit({ key: network }).catch(() => null);
  if (!outcome || outcome.success) return null;
  return refusal(request, 429, "too_many_requests", "Too many requests. Please wait a moment and try again.", { "Retry-After": "60" });
}

/** Puts the protective headers on every reply, including the framework's own errors and redirects. */
export function seal(request: Request, response: Response, settings: Settings): Response {
  const sealed = new Response(response.body, response);
  for (const [name, value] of Object.entries(SITE_HEADERS)) sealed.headers.set(name, value);
  if (isApi(request)) sealed.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  if (!openToGuests(settings)) sealed.headers.set("X-Robots-Tag", "noindex");
  // Pages bring their own policy, with a nonce, from proxy.ts.
  if (isApi(request) || !sealed.headers.has("Content-Security-Policy")) sealed.headers.set("Content-Security-Policy", DATA_POLICY);
  return sealed;
}
