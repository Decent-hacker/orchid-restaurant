import { AppError, type Context } from "./context";

/** Counts one more in a fixed window and tells how many there are now. */
export async function count(ctx: Context, bucket: string, seconds: number) {
  const span = seconds * 1000;
  const window = Math.floor(ctx.now / span);
  const row = await ctx.db
    .prepare(
      `INSERT INTO rate_limits (bucket, window, hits, expires_at) VALUES (?, ?, 1, ?)
       ON CONFLICT (bucket, window) DO UPDATE SET hits = hits + 1 RETURNING hits`,
    )
    .bind(bucket, window, (window + 2) * span)
    .first<{ hits: number }>();
  if (row?.hits === 1) await ctx.db.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(ctx.now).run();
  return row?.hits ?? 0;
}

/** Counts attempts and refuses once the limit is passed. */
export async function limit(ctx: Context, bucket: string, max: number, seconds: number, message = "Too many attempts. Please wait a few minutes and try again.") {
  if ((await count(ctx, bucket, seconds)) > max) throw new AppError(429, "too_many_requests", message);
}

/** Gives an attempt back once it proved genuine, so real guests on one Wi-Fi never use up each other's tries. */
export const forgive = (ctx: Context, bucket: string, seconds: number) =>
  ctx.db
    .prepare("UPDATE rate_limits SET hits = hits - 1 WHERE bucket = ? AND window = ? AND hits > 0")
    .bind(bucket, Math.floor(ctx.now / (seconds * 1000)))
    .run();

const recent = new Map<string, { window: number; hits: number }>();

/** Cheap per-instance guard for polling reads, so refreshing a page does not write to the database. */
export function limitReads(ctx: Context, key: string, max: number) {
  const window = Math.floor(ctx.now / 60_000);
  const entry = recent.get(key);
  if (!entry || entry.window !== window) {
    if (recent.size > 5000) recent.clear();
    recent.set(key, { window, hits: 1 });
    return;
  }
  entry.hits += 1;
  if (entry.hits > max)
    throw new AppError(429, "too_many_requests", "Too many requests. Please wait a moment and try again.");
}
