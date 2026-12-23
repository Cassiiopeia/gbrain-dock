// The embedding choice of this PC: what is detected, what is recommended and why, what is selected now, and saving a new choice.
// One source for the first-run guide, Settings and the CLI.

import { assertSettable } from "../core/custom-setup.ts";
import { canChangeEmbedding } from "./embedding-backup.ts";
import { brainConfigPath, brainValue, inspectBrain } from "../core/brain.ts";
import type { AppConfig } from "../core/config.ts";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { saveConfigValues } from "../core/download.ts";
import { OLLAMA_DEFAULT_URL } from "../core/endpoints.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { ollamaModelsDir } from "../core/ollama-install.ts";
import { listBrains } from "../brains/brains.ts";
import {
  findEmbeddingModel,
  INSTALLABLE_STORAGES,
  listEmbeddingModels,
  recommendEmbedding,
  recommendStorage,
  toGbrainEmbeddingModel,
  type EmbeddingModelInfo,
  type EmbeddingSource,
  type RecommendationInput,
  type StorageKind,
} from "./embedding-rules.ts";
import { detectHardware, type HardwareProbes, type HardwareSnapshot, HOST_PROBES } from "./hardware.ts";

/** The sources a person can pick; "server" (a team server embeds) is only ever recommended. */
export type SelectableEmbeddingSource = Exclude<EmbeddingSource, "server">;

export interface EmbeddingChoice {
  source: SelectableEmbeddingSource;
  modelId: string;
  /** Required for remote-ollama. */
  ollamaUrl?: string;
}

export interface EmbeddingChoiceView {
  hardware: HardwareSnapshot;
  recommendation: { source: EmbeddingSource; modelId: string; isLightMode: boolean; reason: string; ruleId: string };
  /** canMoveLater: a PostgreSQL server is reached by moving an existing brain (Settings > Brain database). */
  storage: { recommended: StorageKind; reason: string; canMoveLater?: boolean; options: { id: StorageKind; isSelectable: boolean }[] };
  models: (EmbeddingModelInfo & { isRecommended: boolean })[];
  current: { source: SelectableEmbeddingSource; modelId: string; ollamaUrl: string };
  /** The brain exists, so another model means re-embedding it. */
  hasBrain: boolean;
  canChange?: boolean;
}

/** The settings a choice writes, to put back when the change on the brain fails. */
export function embeddingConfigSnapshot(config: Pick<AppConfig, "ai" | "ollama">): [string[], unknown][] {
  return [
    [["ai", "isEmbeddingEnabled"], config.ai.isEmbeddingEnabled],
    [["ai", "embeddingModel"], config.ai.embeddingModel],
    [["ai", "embeddingDimensions"], config.ai.embeddingDimensions],
    [["ollama", "embeddingModel"], config.ollama.embeddingModel],
    [["ollama", "remote"], config.ollama.remote],
    [["ollama", "url"], config.ollama.url],
  ];
}

/** After a change that did not finish: the earlier settings come back, then config.json follows what the brain really holds (a step may have gone through), so the screen never shows a choice the brain does not have. */
export function restoreEmbeddingConfig(ctx: Ctx, snapshot: [string[], unknown][]): void {
  saveConfigValues(ctx, snapshot);
  const brain = readBrainEmbedding(ctx);
  if (!brain) return;
  const values: [string[], unknown][] = [[["ai", "isEmbeddingEnabled"], !brain.isDisabled]];
  const model = brain.model?.startsWith("ollama:") ? findEmbeddingModel(brain.model.slice("ollama:".length)) : undefined;
  if (model) values.push([["ai", "embeddingModel"], toGbrainEmbeddingModel(model.id)], [["ai", "embeddingDimensions"], model.dimensions], [["ollama", "embeddingModel"], model.id]);
  saveConfigValues(ctx, values);
}

/** What a saved choice does to a brain that already exists. */
/** enable-and-change-model: embeddings are off in a brain whose vectors have another width, so they are turned on with its own model first and moved after. */
export type EmbeddingTransition = "none" | "disable" | "enable" | "change-model" | "enable-and-change-model";

export interface EmbeddingPlan {
  transition: EmbeddingTransition;
  modelId: string;
  dimensions: number;
}

/** queued: waits for the brain. switching: the model or the setting changes. embedding: the vectors are made in the background. */
export type EmbeddingChangePhase = "idle" | "queued" | "switching" | "embedding" | "done" | "failed";

export interface EmbeddingChangeState {
  phase: EmbeddingChangePhase;
  transition: EmbeddingTransition;
  modelId: string | null;
  /** One line of what happens now or what happened. */
  message: string | null;
  error: string | null;
  /** Chunks made and total while the vectors are made. */
  progress: { done: number; total: number; eta?: string | null } | null;
}

export function currentEmbeddingSource(config: Pick<AppConfig, "ai" | "ollama">): SelectableEmbeddingSource {
  if (!config.ai.isEmbeddingEnabled) return "none";
  return config.ollama.remote ? "remote-ollama" : "local-ollama";
}

/** The input of the rules from what this PC has: hardware, team membership, a company Ollama address, the brain. */
export async function recommendationInputOf(ctx: Ctx, probes: HardwareProbes = HOST_PROBES): Promise<RecommendationInput> {
  const hardware = await detectHardware(ollamaModelsDir(ctx), probes);
  const isTeamMember = listBrains(ctx).some((brain) => brain.hasKey) && !inspectBrain(ctx).initialized;
  // A remote Ollama already saved in config.json is the company address the rules look for
  const companyOllamaUrl = ctx.config.ollama.remote ? ctx.config.ollama.url : null;
  return { hardware, isTeamMember, companyOllamaUrl, isTeamServer: false, brainGigabytes: null, writingToolCount: null };
}

/** What this PC recommends as a choice (a team server embedding means nothing runs here: words only on this PC). */
export async function recommendedEmbeddingChoice(ctx: Ctx, probes: HardwareProbes = HOST_PROBES): Promise<EmbeddingChoice> {
  const input = await recommendationInputOf(ctx, probes);
  const recommendation = recommendEmbedding(input);
  const source: SelectableEmbeddingSource = recommendation.source === "server" ? "none" : recommendation.source;
  return { source, modelId: recommendation.modelId, ...(source === "remote-ollama" && input.companyOllamaUrl ? { ollamaUrl: input.companyOllamaUrl } : {}) };
}

/** The view from the rules' input and the saved choice (no disk or process access: the mock UI and this PC share it). */
export function buildEmbeddingChoiceView(input: RecommendationInput, current: EmbeddingChoiceView["current"], hasBrain: boolean): EmbeddingChoiceView {
  const recommendation = recommendEmbedding(input);
  const storage = recommendStorage(input);
  return {
    hardware: input.hardware,
    recommendation: {
      source: recommendation.source,
      modelId: recommendation.modelId,
      isLightMode: recommendation.isLightMode,
      reason: m(recommendation.reasonKey, recommendation.reasonVariables),
      ruleId: recommendation.ruleId,
    },
    storage: {
      recommended: storage.storage,
      reason: m(storage.reasonKey),
      canMoveLater: process.platform !== "win32",
      options: (["pglite", "local-postgres", "external-postgres"] as StorageKind[]).map((id) => ({ id, isSelectable: INSTALLABLE_STORAGES.includes(id) })),
    },
    models: listEmbeddingModels().map((model) => ({ ...model, isRecommended: model.id === recommendation.modelId })),
    current,
    hasBrain,
  };
}

export async function describeEmbeddingChoice(ctx: Ctx, probes: HardwareProbes = HOST_PROBES): Promise<EmbeddingChoiceView> {
  const input = await recommendationInputOf(ctx, probes);
  const current = { source: currentEmbeddingSource(ctx.config), modelId: ctx.config.ollama.embeddingModel, ollamaUrl: ctx.config.ollama.url };
  return { ...buildEmbeddingChoiceView(input, current, inspectBrain(ctx).initialized), canChange: canChangeEmbedding(ctx) };
}

function checkedChoice(choice: EmbeddingChoice): { model: EmbeddingModelInfo; ollamaUrl: string | null } {
  if (!["local-ollama", "remote-ollama", "none"].includes(choice.source)) throw new DockError("bad_request", m("embedding.error.source"));
  const model = findEmbeddingModel(choice.modelId);
  if (!model) throw new DockError("bad_request", m("embedding.error.model", { model: choice.modelId }));
  const ollamaUrl = choice.ollamaUrl?.trim() || null;
  if (choice.source === "remote-ollama" && !(ollamaUrl && /^https?:\/\/[^/]/i.test(ollamaUrl))) throw new DockError("bad_request", m("embedding.error.url"));
  return { model, ollamaUrl };
}

/** Saves the choice in config.json (the one place the guide, Settings and the CLI all read). */
export function saveEmbeddingChoice(ctx: Ctx, choice: EmbeddingChoice): void {
  const { model, ollamaUrl } = checkedChoice(choice);
  const values: [string[], unknown][] = [
    [["ai", "isEmbeddingEnabled"], choice.source !== "none"],
    [["ai", "embeddingModel"], toGbrainEmbeddingModel(model.id)],
    [["ai", "embeddingDimensions"], model.dimensions],
    [["ollama", "embeddingModel"], model.id],
    [["ollama", "remote"], choice.source === "remote-ollama"],
  ];
  // ollama.manage stays as it is: managesOllama() already ignores it while embeddings are off or remote
  if (choice.source === "remote-ollama") values.push([["ollama", "url"], ollamaUrl]);
  // Back from a remote Ollama: the address is this PC's again
  else if (ctx.config.ollama.remote) values.push([["ollama", "url"], OLLAMA_DEFAULT_URL]);
  for (const [path, value] of values) assertSettable(ctx.stateDir, path, value);
  saveConfigValues(ctx, values);
}

/** What the brain on disk holds now: its embedding model and width and whether embeddings are switched off in it. */
export function readBrainEmbedding(ctx: Ctx): { model: string | null; dimensions: number | null; isDisabled: boolean } | null {
  if (!inspectBrain(ctx).initialized) return null;
  const read = readJsonObject(brainConfigPath(ctx));
  const file = read.state === "ok" ? read.value : null;
  const model = brainValue(file, "embedding_model");
  const dimensions = Number(brainValue(file, "embedding_dimensions"));
  return {
    model: typeof model === "string" ? model : null,
    dimensions: Number.isFinite(dimensions) && dimensions > 0 ? dimensions : null,
    isDisabled: brainValue(file, "embedding_disabled") === true,
  };
}

/** The work a saved choice needs on an existing brain; a brain not created yet needs none (init reads the saved choice). */
export function planEmbeddingTransition(ctx: Ctx, choice: EmbeddingChoice): EmbeddingPlan {
  if (!canChangeEmbedding(ctx)) throw new DockError("bad_request", m("embedding.error.owner"));
  const { model } = checkedChoice(choice);
  const brain = readBrainEmbedding(ctx);
  const plan = (transition: EmbeddingTransition): EmbeddingPlan => ({ transition, modelId: model.id, dimensions: model.dimensions });
  if (!brain) return plan("none");
  if (choice.source === "none") return plan(brain.isDisabled ? "none" : "disable");
  // Turning on in place only fits the width the brain's vector column already has
  if (brain.isDisabled) return plan(brain.dimensions === model.dimensions || brain.dimensions === null ? "enable" : "enable-and-change-model");
  const isSameModel = brain.model === toGbrainEmbeddingModel(model.id) && brain.dimensions === model.dimensions;
  return plan(isSameModel ? "none" : "change-model");
}
