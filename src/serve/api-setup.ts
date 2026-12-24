// Engine API routes of the first-run guide: silent detection, the registered modes and steps, and running one step.

import { recorded } from "../core/action-log.ts";
import { DockError, ok } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import type { Exclusive } from "../commands/setup.ts";
import { detectSetup } from "../onboarding/detect.ts";
import { buildSetupRegistry } from "../onboarding/modes.ts";
import { runStep, type SetupAnswers } from "../onboarding/registry.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { FetchLike } from "./probes.ts";

export interface SetupRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  fetch?: FetchLike;
  exclusive: Exclusive;
  /** True while the automatic install flow runs: a step would install the same things twice. */
  isFlowRunning: () => boolean;
}

export function setupRoutes(deps: SetupRouteDeps): Record<string, RouteHandler> {
  const registry = buildSetupRegistry();
  return {
    "GET /setup/detect": async () => ok("setup", "status", await detectSetup(deps.requestCtx(false))),
    "GET /setup/modes": async () => ok("setup", "status", { modes: registry.view() }),
    "POST /setup/step": async (req) => {
      const request = await body<{ mode?: unknown; step?: unknown; answers?: SetupAnswers }>(req);
      if (typeof request.mode !== "string" || typeof request.step !== "string") throw new DockError("bad_request", "body is { mode, step, answers? }");
      if (deps.isFlowRunning()) throw new DockError("already_running", "the install flow is already running");
      const env = { ctx: deps.requestCtx(true), fetch: deps.fetch, exclusive: deps.exclusive };
      const { mode, step, answers = {} } = request;
      const run = await recorded(env.ctx, "setup.step", { mode, step }, async (action) => {
        const stepRun = await runStep(registry, env, mode, step, answers);
        action.note("result", { status: stepRun.status });
        return stepRun;
      });
      return ok("setup", run.status, run, { apply: run.status === "done" });
    },
  };
}
