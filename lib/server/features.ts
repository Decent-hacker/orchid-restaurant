import { type Feature, FEATURES } from "../shared/operations";
import { AppError, type Context } from "./context";

export function enabledFeatures(ctx: Context): Feature[] {
  const listed = (ctx.settings.OPERATIONS_FEATURES ?? "").split(",").map((name) => name.trim());
  return FEATURES.filter((feature) => listed.includes(feature));
}

export const isOn = (ctx: Context, feature: Feature) => enabledFeatures(ctx).includes(feature);

/** A switched-off feature answers like an action that does not exist. */
export function requireFeature(ctx: Context, feature: Feature) {
  if (!isOn(ctx, feature)) throw new AppError(404, "unknown_action", "That action is not available.");
}

/** Minutes after a booking's start before staff may mark a no-show. A test value until the restaurant decides. */
export function graceMinutes(ctx: Context) {
  const value = Number(ctx.settings.NO_SHOW_GRACE_MINUTES);
  return Number.isInteger(value) && value >= 5 && value <= 120 ? value : 15;
}
