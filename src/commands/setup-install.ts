// Setup steps that install what is missing: bun, gbrain, Ollama and the embedding model.

import { applyBunPath, planBunPath, type BunPathDeps } from "../core/bun-path.ts";
import { managesOllama } from "../core/config.ts";
import { existsSync } from "node:fs";
import type { SetupRequest } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { findGbrainOnPath } from "../core/gbrain.ts";
import { installModel, installOllama, manifestPath, modelManualText, ollamaInstallDir, ollamaManualText, ollamaModelsDir, type ModelInstallResult, type OllamaInstallResult } from "../core/ollama-install.ts";
import { BUN_MANUAL, bunAssetName, installBun } from "../core/runtime-install.ts";
import { hostPlatform } from "../core/platform.ts";
import { probeOllama, type FetchLike } from "../serve/probes.ts";
import { findOllamaExe, realInstallGbrain } from "./setup-brain.ts";

export interface SetupStep {
  id: string;
  label: string;
  /** write: gbrain-dock writes a file or secret; run: a command runs; manual: the user acts; none: nothing to do. */
  kind: "write" | "run" | "manual" | "none";
  detail: string;
  command?: string | null;
  /** Needs the brain to itself (runs inside one maintenance job when a supervisor is running). */
  exclusive?: boolean;
  outcome?: "done" | "skipped" | "failed" | "manual";
  error?: string;
}

/** Installers setup calls (tests pass stubs). */
export interface InstallDeps {
  /** The user PATH registry (tests pass an in-memory store: the real one is the user's). */
  bunPath?: BunPathDeps;
  fetch?: FetchLike;
  installGbrain?: (bun: string, ref: string) => Promise<{ ok: boolean; detail: string }>;
  installBun?: () => Promise<{ bun: string; via: string; note?: string }>;
  installOllama?: () => Promise<OllamaInstallResult>;
  installModel?: () => Promise<ModelInstallResult>;
}

export function markStep(step: SetupStep | undefined, outcome: SetupStep["outcome"], error?: string): void {
  if (!step) return;
  step.outcome = outcome;
  if (error) step.error = error;
}

export function planGbrainInstall(ctx: Ctx, request: SetupRequest, bun: string | null, isGbrainLocated: boolean): SetupStep[] {
  const steps: SetupStep[] = [];
  if (!bun) {
    steps.push(
      request.installMissing
        ? { id: "bun", label: "bun runtime", kind: "run", detail: `bun not found; download ${bunAssetName()}.zip (else use the runtime inside ${hostPlatform.appExe})`, command: BUN_MANUAL }
        : { id: "bun", label: "bun runtime", kind: "manual", detail: "bun not found", command: "gbrain-dock setup --install --apply" },
    );
  }
  // A gbrain on PATH whose cli.ts cannot be found: a second copy would share its data folder.
  const onPath = isGbrainLocated ? null : findGbrainOnPath(ctx);
  if (onPath) {
    // Nothing is installed: both copies would open the same data folder.
    steps.push({ id: "gbrain-install", label: "gbrain on PATH", kind: "manual", detail: `a gbrain is already on PATH (${onPath}) but gbrain-dock cannot tell which src/cli.ts it runs; installing another copy would put two gbrain copies on one data folder`, command: "gbrain-dock config --set paths.gbrainCli=<folder of that gbrain>/src/cli.ts --apply" });
  } else if (!isGbrainLocated) {
    const command = `bun install -g ${ctx.config.gbrain.pinnedRef}`;
    steps.push(
      request.installMissing
        ? { id: "gbrain-install", label: "install gbrain", kind: "run", detail: `gbrain is not installed; install ${ctx.config.gbrain.pinnedRef}`, command }
        : { id: "gbrain-install", label: "install gbrain", kind: "manual", detail: "gbrain is not installed", command: "gbrain-dock setup --install --apply" },
    );
  }
  return steps;
}

/** Ollama and the embedding model: installed automatically with --install, else manual steps. */
export async function planOllama(ctx: Ctx, request: SetupRequest, deps: InstallDeps): Promise<SetupStep[]> {
  const steps: SetupStep[] = [];
  // Started without embeddings: nothing to install or probe for them
  if (!ctx.config.ai.isEmbeddingEnabled) return steps;
  const model = ctx.config.ollama.embeddingModel;
  const ollama = await probeOllama(ctx.config.ollama.url, model, { fetch: deps.fetch });
  if (!ollama.reachable) {
    const exe = findOllamaExe(ctx);
    if (exe && managesOllama(ctx.config)) {
      steps.push({ id: "ollama", label: "Ollama", kind: "none", detail: `${exe}; gbrain-dock serve starts it` });
    } else if (request.installMissing) {
      steps.push(
        exe
          ? { id: "ollama", label: "Ollama", kind: "write", detail: `${exe} is installed; set paths.ollama and ollama.manage=true so gbrain-dock serve starts it`, command: ollamaManualText(ctx) }
          : { id: "ollama", label: "Ollama", kind: "run", detail: `Ollama is not installed; download ${ctx.config.ollama.releaseUrl} into ${ollamaInstallDir(ctx)}`, command: ollamaManualText(ctx) },
      );
    } else {
      steps.push({ id: "ollama", label: "Ollama", kind: "manual", detail: exe ? `${exe} is installed but ${ctx.config.ollama.url} does not answer` : "Ollama is not installed", command: "gbrain-dock setup --install --apply" });
    }
  }
  const isModelPlaced = ollama.model || (!ollama.reachable && existsSync(manifestPath(ollamaModelsDir(ctx), model)));
  if (!isModelPlaced) {
    steps.push(
      request.installMissing
        ? { id: "ollama-model", label: `embedding model ${model}`, kind: "run", detail: `${ollama.reachable ? "ollama pull" : "download from registry.ollama.ai"} ${model}`, command: modelManualText(ctx) }
        : { id: "ollama-model", label: `embedding model ${model}`, kind: "manual", detail: `${model} is not installed`, command: "gbrain-dock setup --install --apply" },
    );
  }
  return steps;
}

/** bun -> gbrain -> Ollama -> model, in that order; a failed step keeps its manual command and the later ones still run. */
export async function applyInstalls(ctx: Ctx, deps: InstallDeps, byId: (id: string) => SetupStep | undefined, foundBun: string | null): Promise<void> {
  const attempt = async (step: SetupStep | undefined, work: () => Promise<string | null>) => {
    if (!step || (step.kind !== "run" && step.kind !== "write")) return;
    try {
      const note = await work();
      if (note) step.detail += ` (${note})`;
      markStep(step, "done");
    } catch (e) {
      // Reported in the step's outcome with its manual command; the remaining steps still run.
      markStep(step, "failed", errorMessage(e));
    }
  };
  let bun = foundBun;
  await attempt(byId("bun"), async () => {
    const result = await (deps.installBun ?? (() => installBun(ctx)))();
    bun = result.bun;
    return `${result.via}: ${result.bun}${result.note ? `; ${result.note}` : ""}`;
  });
  const gbrainStep = byId("gbrain-install");
  if (gbrainStep?.kind === "run" && !bun) markStep(gbrainStep, "failed", "bun is not installed");
  await attempt(gbrainStep, async () => {
    const install = await (deps.installGbrain ?? ((bunPath, ref) => realInstallGbrain(ctx, bunPath, ref)))(bun!, ctx.config.gbrain.pinnedRef);
    if (!install.ok) throw new Error(install.detail);
    return null;
  });
  await attempt(byId("ollama"), async () => {
    const result = await (deps.installOllama ?? (() => installOllama(ctx, { fetch: deps.fetch })))();
    return result.installed ? `installed ${result.exe}` : (result.skippedReason ?? null);
  });
  await attempt(byId("ollama-model"), async () => {
    const result = await (deps.installModel ?? (() => installModel(ctx, { fetch: deps.fetch })))();
    return `${result.via}${result.bytes ? `, ${result.bytes} bytes` : ""}`;
  });
}

/** bun on the user PATH (omp/pi start through bun from PATH): a step that is planned always, written only when no bun is reachable. */
export async function planBunPathStep(ctx: Ctx, request: SetupRequest, bun: string | null, deps: InstallDeps): Promise<SetupStep> {
  const base = { id: "bun-path", label: "bun on PATH (omp/pi)" } as const;
  try {
    const plan = await planBunPath(ctx, deps.bunPath, { willInstallBun: !bun && !!request.installMissing });
    if (plan.change !== "add") return { ...base, kind: "none", detail: plan.detail };
    return { ...base, kind: "write", detail: plan.detail };
  } catch (e) {
    // The registry could not be read: the rest of setup does not depend on it, doctor reports the PATH state.
    return { ...base, kind: "none", detail: `the user PATH could not be read: ${errorMessage(e)}` };
  }
}

/** Plans again after the installs (bun may have been downloaded, or replaced by the embedded runtime), then writes. */
export async function applyBunPathStep(ctx: Ctx, deps: InstallDeps, step: SetupStep | undefined): Promise<void> {
  if (step?.kind !== "write") return;
  try {
    const result = await applyBunPath(ctx, await planBunPath(ctx, deps.bunPath), deps.bunPath);
    step.detail = result.detail;
    markStep(step, result.changed ? "done" : "skipped");
  } catch (e) {
    // Reported in the step's outcome; the remaining steps still run.
    markStep(step, "failed", errorMessage(e));
  }
}
