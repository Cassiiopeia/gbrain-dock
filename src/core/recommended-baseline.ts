// The first start remembers what this version recommends, so that only a later change counts as new.

import { configPath } from "./config.ts";
import type { Ctx } from "./context.ts";
import { saveConfigValues } from "./download.ts";
import { readJsonObject } from "./fsutil.ts";
import { recommendationTable } from "./recommended.ts";

export function rememberRecommendations(ctx: Ctx): void {
  // A damaged file reads as no baseline: it is left for the settings screen to repair, and the start goes on
  if (ctx.config.features.recommendedBaseline || readJsonObject(configPath(ctx.stateDir)).state === "invalid") return;
  saveConfigValues(ctx, [[["features", "recommendedBaseline"], JSON.stringify(recommendationTable())]]);
}
