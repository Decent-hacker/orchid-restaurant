import type { Context } from "./context";
import { newId } from "./crypto";

/** One line of staff history. In a batch it is written only if the statement just before it changed something. */
export const record = (ctx: Context, actor: string, action: string, target: string, detail = "") =>
  ctx.db
    .prepare("INSERT INTO staff_audit (id, actor, action, target, detail, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0")
    .bind(newId(), actor, action, target, detail, ctx.now);
