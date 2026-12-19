// Recommended embedding source, model and storage for this PC. The rules and the model catalog are data
// (embedding-recommendation.json); this file only reads that data and runs the first rule that matches.

import data from "./embedding-recommendation.json";
import type { HardwareSnapshot, OperatingSystemId } from "./hardware.ts";

/** local-ollama: Ollama on this PC. remote-ollama: a company Ollama server. server: a team server embeds. none: no embeddings. */
export type EmbeddingSource = "local-ollama" | "remote-ollama" | "server" | "none";
export type StorageKind = "pglite" | "local-postgres" | "external-postgres";

export interface EmbeddingModelInfo {
  /** Name in the Ollama library (embeddinggemma, qwen3-embedding:0.6b). */
  id: string;
  /** Download size of the model files, measured from registry.ollama.ai. */
  bytes: number;
  /** Length of one vector, read from the model's GGUF header. */
  dimensions: number;
  languages: "multilingual" | "english";
}

interface SourceCondition {
  operatingSystems?: OperatingSystemId[];
  isAppleSilicon?: boolean;
  isTeamMember?: boolean;
  hasCompanyOllamaUrl?: boolean;
  memoryGigabytesAtLeast?: number;
  memoryGigabytesBelow?: number;
  freeDiskGigabytesBelow?: number;
  nvidiaVideoMemoryGigabytesAtLeast?: number;
}

interface StorageCondition {
  isTeamServer?: boolean;
  brainGigabytesAtLeast?: number;
  writingToolCountAtLeast?: number;
}

interface SourceRule {
  id: string;
  when: SourceCondition;
  then: { source: EmbeddingSource; isLightMode?: boolean; reasonKey: string };
}

interface StorageRule {
  id: string;
  when: StorageCondition;
  then: { storage: StorageKind; reasonKey: string };
}

export interface RecommendationInput {
  hardware: HardwareSnapshot;
  /** This PC joined a team brain and has no brain of its own. */
  isTeamMember: boolean;
  /** Address of a company Ollama server, when one is known. */
  companyOllamaUrl: string | null;
  isTeamServer: boolean;
  /** Size of the existing brain; null for a first install. */
  brainGigabytes: number | null;
  /** AI tools that write to the brain at the same time; null when unknown. */
  writingToolCount: number | null;
}

export interface EmbeddingRecommendation {
  ruleId: string;
  source: EmbeddingSource;
  modelId: string;
  /** Local Ollama with the light settings (CPU only, one request at a time). */
  isLightMode: boolean;
  reasonKey: string;
  reasonVariables: Record<string, string | number>;
}

export interface StorageRecommendation {
  ruleId: string;
  storage: StorageKind;
  reasonKey: string;
}

const MODELS = data.models as EmbeddingModelInfo[];
const SOURCE_RULES = data.sourceRules as SourceRule[];
const STORAGE_RULES = data.storageRules as StorageRule[];

export const DEFAULT_EMBEDDING_MODEL_ID: string = data.defaultModelId;
export const MINIMUM_FREE_DISK_GIGABYTES: number = data.minimumFreeDiskGigabytes;
export const INSTALLABLE_STORAGES = data.installableStorages as StorageKind[];

export function listEmbeddingModels(): EmbeddingModelInfo[] {
  return MODELS.map((model) => ({ ...model }));
}

export function findEmbeddingModel(modelId: string): EmbeddingModelInfo | null {
  return MODELS.find((model) => model.id === modelId) ?? null;
}

/** gbrain's own name of an Ollama model (ai.embeddingModel): "embeddinggemma" > "ollama:embeddinggemma". */
export function toGbrainEmbeddingModel(modelId: string): string {
  return `ollama:${modelId}`;
}

/** A missing input never satisfies a threshold: an unknown value cannot be "at least 8" or "below 8". */
function isAtLeast(value: number | null, limit: number | undefined): boolean {
  return limit === undefined || (value !== null && value >= limit);
}

function isBelow(value: number | null, limit: number | undefined): boolean {
  return limit === undefined || (value !== null && value < limit);
}

function matchesSourceCondition(condition: SourceCondition, input: RecommendationInput): boolean {
  const { hardware } = input;
  if (condition.operatingSystems && !condition.operatingSystems.includes(hardware.operatingSystem)) return false;
  if (condition.isAppleSilicon !== undefined && condition.isAppleSilicon !== hardware.isAppleSilicon) return false;
  if (condition.isTeamMember !== undefined && condition.isTeamMember !== input.isTeamMember) return false;
  if (condition.hasCompanyOllamaUrl !== undefined && condition.hasCompanyOllamaUrl !== (input.companyOllamaUrl !== null)) return false;
  return (
    isAtLeast(hardware.memoryGigabytes, condition.memoryGigabytesAtLeast) &&
    isBelow(hardware.memoryGigabytes, condition.memoryGigabytesBelow) &&
    isBelow(hardware.freeDiskGigabytes, condition.freeDiskGigabytesBelow) &&
    isAtLeast(hardware.nvidiaVideoMemoryGigabytes, condition.nvidiaVideoMemoryGigabytesAtLeast)
  );
}

function matchesStorageCondition(condition: StorageCondition, input: RecommendationInput): boolean {
  if (condition.isTeamServer !== undefined && condition.isTeamServer !== input.isTeamServer) return false;
  return isAtLeast(input.brainGigabytes, condition.brainGigabytesAtLeast) && isAtLeast(input.writingToolCount, condition.writingToolCountAtLeast);
}

/** Values the reason sentence may show: what was read from this PC. */
function reasonVariablesOf(hardware: HardwareSnapshot): Record<string, string | number> {
  return {
    memory: hardware.memoryGigabytes ?? 0,
    disk: hardware.freeDiskGigabytes ?? 0,
    minimumDisk: MINIMUM_FREE_DISK_GIGABYTES,
    gpu: hardware.nvidiaGpuName ?? "",
    videoMemory: hardware.nvidiaVideoMemoryGigabytes ?? 0,
  };
}

/** The first source rule that matches; the last rule has no condition, so one always does. */
export function recommendEmbedding(input: RecommendationInput): EmbeddingRecommendation {
  const rule = SOURCE_RULES.find((candidate) => matchesSourceCondition(candidate.when, input)) ?? SOURCE_RULES[SOURCE_RULES.length - 1];
  return {
    ruleId: rule.id,
    source: rule.then.source,
    modelId: DEFAULT_EMBEDDING_MODEL_ID,
    isLightMode: rule.then.isLightMode === true,
    reasonKey: rule.then.reasonKey,
    reasonVariables: reasonVariablesOf(input.hardware),
  };
}

export function recommendStorage(input: RecommendationInput): StorageRecommendation {
  const rule = STORAGE_RULES.find((candidate) => matchesStorageCondition(candidate.when, input)) ?? STORAGE_RULES[STORAGE_RULES.length - 1];
  return { ruleId: rule.id, storage: rule.then.storage, reasonKey: rule.then.reasonKey };
}
