import { type Feature, FEATURES } from "../shared/operations";
import { AppError, type Context, type Settings } from "./context";

export function enabledFeatures(ctx: Context): Feature[] {
  const listed = (ctx.settings.OPERATIONS_FEATURES ?? "").split(",").map((name) => name.trim());
  return FEATURES.filter((feature) => listed.includes(feature));
}

export const isOn = (ctx: Context, feature: Feature) => enabledFeatures(ctx).includes(feature);

/** A switched-off feature answers like an action that does not exist. */
export function requireFeature(ctx: Context, feature: Feature) {
  if (!isOn(ctx, feature)) throw new AppError(404, "unknown_action", "That action is not available.");
}

/** After how many days guests' names and numbers are removed. Null keeps them, which it does until the restaurant has decided. */
export function guestDataDays(settings: Settings) {
  const days = Number(settings.GUEST_DATA_DAYS);
  // A confirmed number opens a table without a new code for 30 days, so nothing shorter would be true.
  return Number.isInteger(days) && days >= 30 && days <= 3650 ? days : null;
}

/** Minutes after a booking's start before staff may mark a no-show. A test value until the restaurant decides. */
export function graceMinutes(ctx: Context) {
  const value = Number(ctx.settings.NO_SHOW_GRACE_MINUTES);
  return Number.isInteger(value) && value >= 5 && value <= 120 ? value : 15;
}
