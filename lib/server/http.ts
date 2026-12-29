import { AppError, type Context, type Database, type Settings } from "./context";
import { sameSecret } from "./crypto";

export const API_BODY_LIMIT = 24_000;
export const WEBHOOK_BODY_LIMIT = 65_536;

/** A home or phone connection owns a whole IPv6 /64, so its addresses count as one visitor. */
export function networkOf(ip: string) {
  if (!ip.includes(":")) return ip;
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1); // IPv4 written as ::ffff:1.2.3.4
  const [head = "", tail] = ip.toLowerCase().split("::");
  const groups = head.split(":").filter(Boolean);
  const end = (tail ?? "").split(":").filter(Boolean);
  const all = tail === undefined ? groups : [...groups, ...Array<string>(Math.max(0, 8 - groups.length - end.length)).fill("0"), ...end];
  return `${all.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export function createContext(request: Request, db: Database, settings: Settings): Context {
  const url = new URL(request.url);
  const cookies = new Map(
    (request.headers.get("cookie") ?? "")
      .split(";")
      .map((entry) => entry.trim().split("="))
      .filter((entry) => entry.length >= 2)
      .map(([name, ...value]) => [name!, value.join("=")] as const),
  );
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const authorization = request.headers.get("authorization") ?? "";
  return {
    db,
    settings,
    now: Date.now(),
    ip,
    network: networkOf(ip),
    origin: url.origin,
    hostname: url.hostname,
    secure: url.protocol === "https:",
    cookies,
    bearer: authorization.startsWith("Bearer ") ? authorization.slice(7) : null,
    requestId: crypto.randomUUID(),
    fetch: (input, init) => fetch(input, init),
  };
}

/** Stops reading as soon as the limit is passed, so a huge body is never held in memory. */
export async function readBody(request: Request, maxBytes: number) {
  const tooLarge = () => new AppError(413, "body_too_large", "That request is too large.");
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Browser changes must come from this exact site, as JSON, with a matching anti-forgery cookie and header. */
export async function guardMutation(request: Request, ctx: Context) {
  const refused = () =>
    new AppError(403, "request_refused", "This request could not be verified. Refresh the page and try again.");
  if (request.headers.get("origin") !== ctx.origin) throw refused();
  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json") throw new AppError(415, "json_required", "Send this request as JSON.");
  const cookie = ctx.cookies.get(ctx.secure ? "__Host-orchid_csrf" : "orchid_dev_csrf");
  const header = request.headers.get("x-orchid-csrf");
  if (!cookie || !header || cookie.length < 16 || !(await sameSecret(cookie, header))) throw refused();
}

export function json(ctx: Context, body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Request-Id", ctx.requestId);
  return new Response(JSON.stringify(body), { ...init, headers });
}

/** Refusals worth an alert when they pile up. Only the code is logged, never what was typed or by whom. */
const WATCHED = new Set(["staff_key_refused", "bad_signature", "payment_not_verified", "challenge_failed", "table_code_not_valid", "code_wrong", "too_many_requests"]);

export function failure(ctx: Context, error: unknown) {
  if (error instanceof AppError && WATCHED.has(error.code)) console.warn("security_refused", ctx.requestId, error.code);
  if (error instanceof AppError)
    return json(ctx, { error: error.message, code: error.code, requestId: ctx.requestId, ...error.extra }, { status: error.status });
  // The message may contain SQL or addresses, so only the type and request id are logged.
  console.error("request_failed", ctx.requestId, error instanceof Error ? error.name : typeof error);
  return json(
    ctx,
    { error: "Something went wrong. Please try again.", code: "server_error", requestId: ctx.requestId },
    { status: 500 },
  );
}
