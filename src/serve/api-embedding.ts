import { redactText } from "../core/redact.ts";
import { prepareEmbeddingBackup } from "../onboarding/embedding-backup.ts";
import { estimateFinishAt } from "../maintenance/progress-eta.ts";
import { m } from "../core/i18n.ts";
// Engine API routes of the embedding choice: what this PC recommends, the saved choice, and bringing an existing brain to a new one.
// Pages and facts stay; the vectors are made again in the background and the screen follows the change.

import { DockError, ok } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { describeEmbeddingChoice, embeddingConfigSnapshot, planEmbeddingTransition, restoreEmbeddingConfig, saveEmbeddingChoice, type EmbeddingChangeState, type EmbeddingChoice } from "../onboarding/embedding-choice.ts";
import { runEmbeddingTransition } from "../onboarding/embedding-transition.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { MaintenanceQueue } from "./queue.ts";
import type { OllamaService } from "./ollama.ts";

export interface EmbeddingRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  queue: Pick<MaintenanceQueue, "submit">;
  ollama?: Pick<OllamaService, "start">;
}

const IDLE_CHANGE: EmbeddingChangeState = { phase: "idle", transition: "none", modelId: null, message: null, error: null, progress: null };

function choiceOf(request: { source?: unknown; modelId?: unknown; ollamaUrl?: unknown }): EmbeddingChoice {
  if (typeof request.source !== "string" || typeof request.modelId !== "string") throw new DockError("bad_request", "body is { source, modelId, ollamaUrl? }");
  return { source: request.source as EmbeddingChoice["source"], modelId: request.modelId, ollamaUrl: typeof request.ollamaUrl === "string" ? request.ollamaUrl : undefined };
}

export function embeddingRoutes(deps: EmbeddingRouteDeps): Record<string, RouteHandler> {
  let change: EmbeddingChangeState = IDLE_CHANGE;
  let active: AbortController | null = null;
  return {
    "GET /setup/embedding": async () => ok("embedding", "status", { ...(await describeEmbeddingChoice(deps.requestCtx(false))), change }),
    "POST /setup/embedding": async (req) => {
      const input = await body<{ source?: unknown; modelId?: unknown; ollamaUrl?: unknown; cancel?: boolean }>(req);
      if (input.cancel === true) {
        active?.abort();
        return ok("embedding", "cancelled", { change }, { apply: true });
      }
      if (active) throw new DockError("already_running", "an embedding change is still running");
      const choice = choiceOf(input);
      const original = deps.requestCtx(false);
      const plan = planEmbeddingTransition(original, choice);
      if (plan.transition === "none") {
        saveEmbeddingChoice(deps.requestCtx(true), choice);
        change = IDLE_CHANGE;
        return ok("embedding", "applied", { plan, change }, { apply: true });
      }
      const controller = new AbortController();
      active = controller;
      const { signal } = controller;
      change = { ...IDLE_CHANGE, phase: "queued", transition: plan.transition, modelId: plan.modelId };
      const { job, result } = deps.queue.submit({
        kind: "gbrain_cli",
        label: `embedding: ${plan.transition} ${plan.modelId}`,
        run: async () => {
          signal.throwIfAborted();
          const ctx = deps.requestCtx(true);
          // The active brain may have changed while another task owned the queue.
          if (ctx.gbrainHome !== original.gbrainHome || planEmbeddingTransition(ctx, choice).transition !== plan.transition) throw new Error(m("embedding.error.owner"));
          const previous = embeddingConfigSnapshot(ctx.config);
          const backup = prepareEmbeddingBackup(ctx, previous);
          let message: string;
          try {
            saveEmbeddingChoice(ctx, choice);
            change = { ...change, phase: "switching" };
            let tail = "";
            const first = { at: Date.now(), done: 0 };
            message = await runEmbeddingTransition(ctx, makeGbrainRunner(ctx), plan, {
              signal,
              startOllama: deps.ollama ? async () => {
                await deps.ollama!.start();
                ctx.config.ollama.url = deps.requestCtx(false).config.ollama.url;
              } : undefined,
              onProgress: ({ bytes, total }) => {
                change = { ...change, progress: total ? { done: bytes, total } : null };
              },
              onChunk: (text) => {
                tail = (tail + text).slice(-1024);
                const hit = [...tail.matchAll(/\[(?:migrate\.reembed|embed\.pages)\]\s+(\d+)\/(\d+)/g)].pop();
                const done = Number(hit?.[1]), total = Number(hit?.[2]);
                if (total > 0 && done <= total) change = { ...change, phase: "embedding", progress: { done, total, eta: estimateFinishAt(first, { at: Date.now(), done }, total) } };
              },
            });
            signal.throwIfAborted();
          } catch (error) {
            // Restore the database before the queue lets the server open it again.
            try {
              backup.rollback();
              restoreEmbeddingConfig(ctx, previous);
            } catch (failure) {
              // A failed restore needs manual attention. Do not suggest an automatic retry.
              throw new Error(m("embedding.error.restore") + " " + errorMessage(failure));
            }
            throw new Error(signal.aborted ? m("embedding.error.stopped") : m("embedding.error.retry") + " " + errorMessage(error));
          }
          backup.release();
          return message;
        },
        describe: (message) => message,
      });
      void result.then((message) => {
        change = { ...change, phase: "done", message };
      }, (error) => {
        change = { ...change, phase: "failed", error: redactText(errorMessage(error)) };
      }).finally(() => { active = null; });
      return ok("embedding", "queued", { plan, job, change }, { apply: true });
    },
  };
}
