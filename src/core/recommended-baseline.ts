// The first start remembers what this version recommends, so that only a later change counts as new.

import type { Ctx } from "./context.ts";
import { saveConfigValues } from "./download.ts";
import { recommendationTable } from "./recommended.ts";

export function rememberRecommendations(ctx: Ctx): void {
  if (ctx.config.features.recommendedBaseline) return;
  saveConfigValues(ctx, [[["features", "recommendedBaseline"], JSON.stringify(recommendationTable())]]);
}
