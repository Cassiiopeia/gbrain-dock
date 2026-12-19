// Engine API routes of the embedding choice: what this PC recommends, the saved choice, and bringing an existing brain to a new one.
// Pages and facts stay; the vectors are made again in the background and the screen follows the change.

import { DockError, ok, type MaintenanceRun } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { describeEmbeddingChoice, embeddingConfigSnapshot, planEmbeddingTransition, restoreEmbeddingConfig, saveEmbeddingChoice, type EmbeddingChangeState, type EmbeddingChoice } from "../onboarding/embedding-choice.ts";
import { runEmbeddingTransition } from "../onboarding/embedding-transition.ts";
import type { MaintenanceRunner } from "../maintenance/runner.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { MaintenanceQueue } from "./queue.ts";
import type { OllamaService } from "./ollama.ts";

export interface EmbeddingRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  queue: Pick<MaintenanceQueue, "submit">;
  maintenance?: Pick<MaintenanceRunner, "start" | "status">;
  ollama?: Pick<OllamaService, "start">;
}

const IDLE_CHANGE: EmbeddingChangeState = { phase: "idle", transition: "none", modelId: null, message: null, error: null, progress: null };

function choiceOf(request: { source?: unknown; modelId?: unknown; ollamaUrl?: unknown }): EmbeddingChoice {
  if (typeof request.source !== "string" || typeof request.modelId !== "string") throw new DockError("bad_request", "body is { source, modelId, ollamaUrl? }");
  return { source: request.source as EmbeddingChoice["source"], modelId: request.modelId, ollamaUrl: typeof request.ollamaUrl === "string" ? request.ollamaUrl : undefined };
}

/** The embed step of a running maintenance run, with how far it got. */
function embedProgressOf(run: MaintenanceRun | null): { done: number; total: number } | null {
  const progress = run?.steps.find((step) => step.name === "embed" && step.progress)?.progress;
  return progress ? { done: progress.done, total: progress.total } : null;
}

export function embeddingRoutes(deps: EmbeddingRouteDeps): Record<string, RouteHandler> {
  let change: EmbeddingChangeState = IDLE_CHANGE;

  /** The change as the screen sees it: while vectors are made, how far the maintenance run is. */
  const currentChange = (): EmbeddingChangeState => {
    if (change.phase !== "embedding") return change;
    const running = deps.maintenance?.status().running ?? null;
    return { ...change, progress: embedProgressOf(running) ?? change.progress };
  };

  const followEmbedding = async (message: string): Promise<void> => {
    if (!deps.maintenance) {
      change = { ...change, phase: "done", message };
      return;
    }
    change = { ...change, phase: "embedding", message, progress: null };
    try {
      const { done } = deps.maintenance.start({ trigger: "manual", steps: ["embed"] });
      const run = await done;
      const failed = run.steps.find((step) => step.name === "embed" && step.result !== "ok");
      change = failed ? { ...change, phase: "failed", error: failed.detail ?? failed.result, progress: embedProgressOf(run) } : { ...change, phase: "done", progress: embedProgressOf(run) };
    } catch (error) {
      // The screen shows the failure; the queue job that made the chunks already finished
      change = { ...change, phase: "failed", error: errorMessage(error) };
    }
  };

  return {
    "GET /setup/embedding": async () => ok("embedding", "status", { ...(await describeEmbeddingChoice(deps.requestCtx(false))), change: currentChange() }),
    "POST /setup/embedding": async (req) => {
      const choice = choiceOf(await body<{ source?: unknown; modelId?: unknown; ollamaUrl?: unknown }>(req));
      if (["queued", "switching", "embedding"].includes(change.phase)) throw new DockError("already_running", "an embedding change is still running");
      // Saved before the brain is touched: a restart in between starts from the new choice
      const plan = planEmbeddingTransition(deps.requestCtx(false), choice);
      const earlierSettings = embeddingConfigSnapshot(deps.requestCtx(false).config);
      saveEmbeddingChoice(deps.requestCtx(true), choice);
      if (plan.transition === "none") return ok("embedding", "applied", { plan, change: IDLE_CHANGE }, { apply: true });
      change = { phase: "queued", transition: plan.transition, modelId: plan.modelId, message: null, error: null, progress: null };
      const { job } = deps.queue.submit({
        kind: "gbrain_cli",
        label: `embedding: ${plan.transition} ${plan.modelId}`,
        run: async () => {
          change = { ...change, phase: "switching" };
          try {
            const ctx = deps.requestCtx(true);
            const message = await runEmbeddingTransition(ctx, makeGbrainRunner(ctx), plan, { startOllama: deps.ollama ? () => deps.ollama!.start() : undefined });
            // Only turning on leaves chunks without a vector; a model change re-embeds inside the same command
            if (plan.transition === "enable") void followEmbedding(message);
            else change = { ...change, phase: "done", message };
            return message;
          } catch (error) {
            // Shown on the screen; the queue keeps the failure in the job too
            change = { ...change, phase: "failed", error: errorMessage(error) };
            restoreEmbeddingConfig(deps.requestCtx(true), earlierSettings);
            throw error;
          }
        },
        describe: (message) => message,
      });
      return ok("embedding", "queued", { plan, job, change }, { apply: true });
    },
  };
}
