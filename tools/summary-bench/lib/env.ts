// Run environment: app context (read only), the configured endpoint, key and models, prompt files, results folder.

import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { makeCtx, type Ctx } from "../../../src/core/context.ts";
import { effectiveBaseUrl } from "../../../src/core/llm.ts";
import { getSecret } from "../../../src/core/secrets.ts";
import { intFlag, type Args } from "./args.ts";
import { makeGateway, type Gateway } from "./gateway.ts";
import { Store } from "./store.ts";

export const BENCH_DIR = resolve(import.meta.dir, "..");
/** Requests in flight from this tool never exceed this, whatever --max-parallel says. */
export const HARD_PARALLEL_CAP = 6;

export interface ModelEntry {
  id: string;
  label: string;
}

export interface PromptEntry {
  name: string;
  text: string;
  headings: string[];
}

export interface Env {
  ctx: Ctx;
  args: Args;
  store: Store;
  runName: string;
  models: ModelEntry[];
  prompts: PromptEntry[];
  maxParallel: number;
  /** Lazily built: the key is decrypted only by stages that call the gateway. */
  gateway(): Promise<Gateway>;
  embeddingModel: string;
  ollamaUrl: string;
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function resultsRoot(): string {
  return join(BENCH_DIR, "results");
}

/** --model names (comma separated) or, by default, the summary model and its fallback from the app config. */
function loadModels(ctx: Ctx, filter: string[] | null): ModelEntry[] {
  const configured = [ctx.config.ai.model, ctx.config.summarize.fallbackModel].map((name) => name.trim()).filter(Boolean);
  const names = [...new Set(filter ?? configured)];
  if (names.length === 0) throw new Error("no model selected (pass --model or choose a model in the app settings)");
  return names.map((name) => ({ id: name, label: name }));
}

/** prompts/<name>.md is the system prompt, prompts/<name>.headings.json the required "## ..." headings. */
export function loadPrompts(filter: string[] | null): PromptEntry[] {
  const dir = join(BENCH_DIR, "prompts");
  const names = readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)).sort();
  const picked = names.filter((n) => !filter || filter.includes(n));
  if (picked.length === 0) throw new Error(`no prompt selected (available: ${names.join(", ")})`);
  return picked.map((name) => {
    const headingsFile = join(dir, `${name}.headings.json`);
    if (!existsSync(headingsFile)) throw new Error(`prompts/${name}.headings.json is missing`);
    const headings = JSON.parse(readFileSync(headingsFile, "utf8")) as string[];
    return { name, text: readFileSync(join(dir, `${name}.md`), "utf8").trim(), headings };
  });
}

/** Most recent results folder other than `current` (names start with the date, so name order is time order). */
export function previousRun(current: string): string | null {
  const root = resultsRoot();
  if (!existsSync(root)) return null;
  const older = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name < current && existsSync(join(root, e.name, "metrics.json")))
    .map((e) => e.name)
    .sort();
  return older.length ? older[older.length - 1]! : null;
}

export function makeEnv(args: Args, listFilter: (name: string) => string[] | null): Env {
  const ctx = makeCtx();
  const runName = args.flags.get("run") ?? `${today()}-${args.flags.get("label") ?? "bench"}`;
  const models = loadModels(ctx, listFilter("model"));
  const maxParallel = Math.min(HARD_PARALLEL_CAP, Math.max(1, intFlag(args, "max-parallel", 3)));
  let gateway: Promise<Gateway> | null = null;
  const env: Env = {
    ctx,
    args,
    store: new Store(join(resultsRoot(), runName)),
    runName,
    models,
    prompts: loadPrompts(listFilter("prompt")),
    maxParallel,
    embeddingModel: ctx.config.ollama.embeddingModel,
    ollamaUrl: process.env.SUMMARY_BENCH_OLLAMA_URL ?? ctx.config.ollama.url,
    gateway() {
      gateway ??= (async () => {
        const key = await getSecret(ctx, "api-key");
        if (!key) throw new Error("AI API key is not stored (set it in the app settings)");
        const base = process.env.SUMMARY_BENCH_BASE_URL ?? effectiveBaseUrl(ctx.config);
        if (!base) throw new Error("no base URL: choose an OpenAI-compatible provider in the app settings or set SUMMARY_BENCH_BASE_URL");
        return makeGateway(base, key);
      })();
      return gateway;
    },
  };
  mkdirSync(env.store.dir, { recursive: true });
  return env;
}
