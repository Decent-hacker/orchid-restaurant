import handler from "vinext/server/fetch-handler";
import type { Settings } from "./lib/server/context";
import { networkOf } from "./lib/server/http";
import { overLimit, screen, seal, type VisitorLimit } from "./lib/server/security";

export * from "vinext/server/fetch-handler";

/** The front door. Every request except a photo or script comes in here, and every reply leaves here. */
export default {
  async fetch(request: Request, env: Settings & { VISITOR_LIMIT?: VisitorLimit }, context: Parameters<typeof handler.fetch>[2]) {
    const network = networkOf(request.headers.get("cf-connecting-ip") ?? "local");
    const refused = screen(request, env) ?? (await overLimit(request, env.VISITOR_LIMIT, network));
    return seal(request, refused ?? (await handler.fetch(request, env, context)), env);
  },
};
