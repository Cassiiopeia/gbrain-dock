// GET /metrics: the recorded measurements and the limits they pass (src/metrics/).

import { loadConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { ok } from "../core/contract.ts";
import { metricsView } from "../metrics/store.ts";
import type { RouteHandler } from "./api-system.ts";

export function metricsRoutes(deps: { requestCtx: (apply: boolean) => Ctx }): Record<string, RouteHandler> {
  return {
    "GET /metrics": async () => {
      const ctx = deps.requestCtx(false);
      return ok("metrics", "status", metricsView(ctx.stateDir, loadConfig(ctx.stateDir).metrics));
    },
  };
}
