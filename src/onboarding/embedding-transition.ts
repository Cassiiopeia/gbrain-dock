// Brings an existing brain to a saved embedding choice: switch embeddings off, turn them on in place, or move to another model.
// Pages and facts always stay; only the vectors are made again.

import { managesOllama } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import type { GbrainRun, GbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import type { ProgressFn } from "../core/download.ts";
import { toGbrainEmbeddingModel } from "./embedding-rules.ts";
import { readBrainEmbedding, type EmbeddingPlan } from "./embedding-choice.ts";
import { modelStep } from "./steps/model.ts";
import { ollamaStep } from "./steps/ollama.ts";

/** A whole-brain re-embed can take long on a CPU: one hour before the command is given up. */
const REEMBED_TIMEOUT_MILLISECONDS = 3_600_000;
const QUICK_COMMAND_TIMEOUT_MILLISECONDS = 120_000;

/** What gbrain says went wrong: the "message" of its JSON answer, else the last line it printed. */
function failureText(run: GbrainRun): string {
  const answer = run.json as { message?: unknown } | null;
  if (answer && typeof answer.message === "string") return answer.message;
  return (run.stderr || run.stdout).trim().split("\n").slice(-1)[0] ?? "";
}

async function runGbrain(gbrain: GbrainRunner, args: string[], timeoutMs: number, onChunk?: (text: string) => void, signal?: AbortSignal): Promise<string> {
  const run = await gbrain.run(args, { timeoutMs, onChunk, signal });
  if (run.exitCode !== 0) throw new Error(`gbrain ${args.slice(0, 2).join(" ")} exited ${run.exitCode}: ${failureText(run)}`);
  return run.stdout.trim().split("\n").slice(-1)[0] ?? "";
}

/** Ollama and the model on this PC before gbrain talks to them (a remote Ollama is the company's to keep). */
async function ensureLocalOllama(ctx: Ctx, onProgress?: ProgressFn): Promise<void> {
  if (ctx.config.ollama.remote) {
    for (const step of [ollamaStep, modelStep]) {
      const probe = await step.check(ctx);
      if (!probe.ok) throw new Error(probe.detail);
    }
    return;
  }
  for (const part of [ollamaStep, modelStep]) {
    if ((await part.check(ctx)).ok) continue;
    const installed = await part.install(ctx, { onProgress });
    if (!installed.ok) throw new Error(installed.detail);
  }
}

export interface TransitionHooks {
  signal?: AbortSignal;
  onProgress?: ProgressFn;
  /** Lines the gbrain command prints while it works (re-embed progress). */
  onChunk?: (text: string) => void;
  /** Starts the Ollama this app manages, once it is installed; absent without a running engine. */
  startOllama?: () => Promise<void>;
}

/** Runs the plan; the brain must be free (the maintenance queue stops the server first). Returns a one-line result. */
export async function runEmbeddingTransition(ctx: Ctx, gbrain: GbrainRunner, plan: EmbeddingPlan, hooks: TransitionHooks = {}): Promise<string> {
  const gbrainModel = toGbrainEmbeddingModel(plan.modelId);
  if (plan.transition === "none") return m("embedding.change.nothing");
  if (plan.transition === "disable") {
    // Searches stop waiting for a vector that cannot be made; the vectors already stored stay
    await runGbrain(gbrain, ["config", "set", "embedding_disabled", "true"], QUICK_COMMAND_TIMEOUT_MILLISECONDS);
    return m("embedding.change.disabled");
  }
  await ensureLocalOllama(ctx, hooks.onProgress);
  hooks.signal?.throwIfAborted();
  if (managesOllama(ctx.config)) await hooks.startOllama?.();
  const dimensions = String(plan.dimensions);
  if (plan.transition === "enable-and-change-model") {
    // Turned on with the model and width the brain has (no vector is made yet), then everything moves to the chosen model
    const own = readBrainEmbedding(ctx);
    if (!own?.model || !own.dimensions) throw new Error(m("embedding.error.brainUnreadable"));
    await runGbrain(gbrain, ["embeddings", "enable", "--embedding-model", own.model, "--embedding-dimensions", String(own.dimensions)], QUICK_COMMAND_TIMEOUT_MILLISECONDS);
  }
  if (plan.transition === "enable") {
    await runGbrain(gbrain, ["embeddings", "enable", "--embedding-model", gbrainModel, "--embedding-dimensions", dimensions], QUICK_COMMAND_TIMEOUT_MILLISECONDS);
    hooks.signal?.throwIfAborted();
    await runGbrain(gbrain, ["embed", "--stale"], REEMBED_TIMEOUT_MILLISECONDS, hooks.onChunk, hooks.signal);
    return m("embedding.change.enabled");
  }
  // Free of cost (--max-cost-usd 0): a local or company model never bills
  await runGbrain(gbrain, ["migrate", "embeddings", "--to", gbrainModel, "--dim", dimensions, "--yes", "--max-cost-usd", "0", "--json"], REEMBED_TIMEOUT_MILLISECONDS, hooks.onChunk, hooks.signal);
  return m("embedding.change.moved", { model: plan.modelId });
}
