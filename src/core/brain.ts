// Read-only view of the gbrain brain under ctx.gbrainHome (<gbrainHome>/.gbrain), without opening the database.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AppConfig } from "./config.ts";
import { gbrainLlmKeys } from "./llm.ts";
import type { Ctx } from "./context.ts";
import { readJsonObject, type JsonRead } from "./fsutil.ts";

export function brainDir(ctx: Pick<Ctx, "gbrainHome">): string {
  return join(ctx.gbrainHome, ".gbrain");
}

export function brainConfigPath(ctx: Pick<Ctx, "gbrainHome">): string {
  return join(brainDir(ctx), "config.json");
}

export interface BrainInfo {
  configFile: JsonRead;
  initialized: boolean;
  engine: string | null;
  databasePath: string | null;
  detail: string;
}

export function inspectBrain(ctx: Pick<Ctx, "gbrainHome">): BrainInfo {
  const file = brainConfigPath(ctx);
  const read = readJsonObject(file);
  if (read.state === "missing") return { configFile: read, initialized: false, engine: null, databasePath: null, detail: `no brain at ${brainDir(ctx)}` };
  if (read.state === "invalid") return { configFile: read, initialized: false, engine: null, databasePath: null, detail: `${file} is not valid JSON: ${read.error}` };
  const engine = typeof read.value.engine === "string" ? read.value.engine : null;
  const dbPath = typeof read.value.database_path === "string" ? read.value.database_path : engine === "pglite" ? join(brainDir(ctx), "brain.pglite") : null;
  if (engine === "pglite" && dbPath && !existsSync(dbPath)) {
    return { configFile: read, initialized: false, engine, databasePath: dbPath, detail: `config names ${dbPath}, which does not exist` };
  }
  if (!engine) return { configFile: read, initialized: false, engine: null, databasePath: dbPath, detail: "config.json has no engine" };
  return { configFile: read, initialized: true, engine, databasePath: dbPath, detail: `${engine} brain at ${dbPath ?? brainDir(ctx)}` };
}

/** Embeddings are switched off in this brain: gbrain searches it by words only. */
export function isKeywordOnlyBrain(ctx: Pick<Ctx, "gbrainHome">): boolean {
  const read = readJsonObject(brainConfigPath(ctx));
  return read.state === "ok" && read.value.embedding_disabled === true;
}

/** gbrain's own version: the VERSION file at the package root next to src/cli.ts. */
export function gbrainVersionFromCli(cli: string): string | null {
  try {
    const version = readFileSync(join(dirname(dirname(cli)), "VERSION"), "utf8").trim();
    return version || null;
  } catch {
    // No VERSION file: the version is unknown.
    return null;
  }
}

/** The AI settings gbrain-dock wants in the brain, as gbrain file-plane keys. */
export function desiredBrainAi(config: AppConfig): Record<string, string | number> {
  return {
    ...gbrainLlmKeys(config),
    embedding_model: config.ai.embeddingModel,
    embedding_dimensions: config.ai.embeddingDimensions,
  };
}

/** Keys that size the vector schema: fixed at `gbrain init`, changed only by a re-embed migration. */
export const SCHEMA_SIZING_KEYS = ["embedding_model", "embedding_dimensions"];

export function brainValue(cfg: Record<string, unknown> | null, key: string): unknown {
  if (!cfg) return undefined;
  if (key in cfg) return cfg[key];
  let node: unknown = cfg;
  for (const segment of key.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}
