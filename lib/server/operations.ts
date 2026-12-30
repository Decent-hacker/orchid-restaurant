import type { Operations } from "../shared/operations";
import { currentClosures, todaysArrivals } from "./arrivals";
import type { Context } from "./context";
import { enabledFeatures, graceMinutes } from "./features";
import { formsOpen, phoneCheck } from "./integrations";
import { waitingToJoin } from "./party";
import { staffPreorders } from "./preorders";
import { loadPolicy } from "./reservations";
import { openIssues } from "./service";
import { staffWaitlist } from "./waitlist";

/** What the service desk needs for the features that are switched on. Null when none are. */
export async function operationsState(ctx: Context): Promise<Operations | null> {
  const features = enabledFeatures(ctx);
  if (!features.length) return null;
  const on = async <T>(feature: (typeof features)[number], load: (ctx: Context) => Promise<T[]>) =>
    features.includes(feature) ? load(ctx) : [];
  const [{ policy }, arrivals, closures, waitlist, preorders, issues, joins] = await Promise.all([
    loadPolicy(ctx),
    on("arrival", todaysArrivals),
    on("arrival", currentClosures),
    on("waitlist", staffWaitlist),
    on("preorders", staffPreorders),
    on("service", openIssues),
    on("sharedtable", () => waitingToJoin(ctx, null)),
  ]);
  return {
    features,
    tables: policy.tables.filter((table) => table.active).map(({ id, seats }) => ({ id, seats })),
    graceMinutes: graceMinutes(ctx),
    arrivals,
    closures,
    waitlist,
    preorders,
    issues,
    joins,
    phoneCheck: features.includes("sharedtable") ? phoneCheck(ctx.settings) : null,
    formsOpen: formsOpen(ctx.settings),
  };
}
