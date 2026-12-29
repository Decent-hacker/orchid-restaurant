import { env } from "cloudflare:workers";
import type { Database, Settings } from "@/lib/server/context";
import { createContext, failure, json, readBody, WEBHOOK_BODY_LIMIT } from "@/lib/server/http";
import { limitReads } from "@/lib/server/limits";
import { handleWebhook } from "@/lib/server/payments";

/** Provider events carry their own signature, so browser origin and anti-forgery checks do not apply here. */
export async function POST(request: Request) {
  const bindings = env as unknown as Settings & { DB: Database };
  const ctx = createContext(request, bindings.DB, bindings);
  try {
    limitReads(ctx, `webhook:${ctx.network}`, 600);
    const body = await readBody(request, WEBHOOK_BODY_LIMIT);
    return json(ctx, await handleWebhook(ctx, body, request.headers.get("x-razorpay-signature")));
  } catch (error) {
    return failure(ctx, error);
  }
}
