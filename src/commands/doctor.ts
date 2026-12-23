// gbrain-dock doctor: read-only checks of everything the personal gbrain needs. Never writes, never prints secrets.

import { networkSettingChecks } from "./doctor-network.ts";
import { makeHarnessCtx } from "./harness.ts";
import { HARNESSES } from "../harness/registry.ts";
import { liveMcp } from "../harness/live.ts";
import { m } from "../core/i18n.ts";
import { realBunVersion } from "../core/runtime-install.ts";
import { existsSync } from "node:fs";
import { planBunPath, type BunPathDeps } from "../core/bun-path.ts";
import { readBrainEmbedding } from "../onboarding/embedding-choice.ts";
import { brainValue, desiredBrainAi, gbrainVersionFromCli, inspectBrain, SCHEMA_SIZING_KEYS, type BrainInfo } from "../core/brain.ts";
import { fixedSettings, readAdminSettings } from "../core/admin-settings.ts";
import { configPath } from "../core/config.ts";
import { ok, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { findBun, findGbrainCli, makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { getPointer, readJsonObject } from "../core/fsutil.ts";
import { hasSecret, SECRET_STORE } from "../core/secrets.ts";
import { effectiveBaseUrl, isProvider, providerNeedsKey, PROVIDERS } from "../core/llm.ts";
import { webviewRuntime, type WebviewRuntime } from "../ui/window/runtime.ts";
import { readWindowFallback, readWindowRecord, windowLogPath } from "../ui/window/state.ts";
import { CLI_NAME } from "../core/product.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine } from "../serve/client.ts";
import { probeHealth, probeOllama, probeReachable, type FetchLike } from "../serve/probes.ts";
import { spawnHidden } from "../core/hidden-process.ts";

export interface DoctorCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  /** What to run or do when the check fails (null when ok). */
  fix: string | null;
}

export interface DoctorReport {
  ok: boolean;
  passed: number;
  failed: number;
  checks: DoctorCheck[];
}

export interface DoctorDeps {
  gbrain?: GbrainRunner;
  fetch?: FetchLike;
  bunVersion?: (bun: string) => Promise<string | null>;
  /** The user PATH registry the bun-on-PATH check reads (tests pass an in-memory store). */
  bunPath?: BunPathDeps;
  /** The WebView2 Runtime check of the app-window check (defaults to the registry). */
  windowRuntime?: () => Promise<WebviewRuntime>;
  /** Whether a supervisor answers the engine API (defaults to a real probe). */
  supervised?: () => Promise<boolean>;
}

const ENV_OVERRIDES: Record<string, string> = {
  chat_model: "GBRAIN_CHAT_MODEL",
  expansion_model: "GBRAIN_EXPANSION_MODEL",
  embedding_model: "GBRAIN_EMBEDDING_MODEL",
  embedding_dimensions: "GBRAIN_EMBEDDING_DIMENSIONS",
};

/** Compares the brain's AI settings (env override, file plane, then DB plane when no server holds the brain) with config. */
async function checkAiSettings(
  ctx: Ctx,
  gbrain: GbrainRunner,
  brain: BrainInfo,
  isGbrainLocated: boolean,
  isServerAnswering: boolean,
): Promise<{ isOk: boolean; detail: string; isSizingMismatch: boolean }> {
  const brainConfig = brain.configFile.state === "ok" ? brain.configFile.value : null;
  const mismatched: string[] = [];
  const unverified: string[] = [];
  const matched: string[] = [];
  for (const [key, want] of Object.entries(desiredBrainAi(ctx.config))) {
    const envName = ENV_OVERRIDES[key];
    let have: unknown = envName && ctx.env[envName] ? ctx.env[envName] : brainValue(brainConfig, key);
    let source = envName && ctx.env[envName] ? "env" : "file";
    if (have === undefined && !SCHEMA_SIZING_KEYS.includes(key) && brain.initialized && isGbrainLocated && !isServerAnswering) {
      // DB-plane value: only readable while no server holds the brain.
      const configGet = await gbrain.run(["config", "get", key], { timeoutMs: 60_000 });
      if (configGet.exitCode === 0 && configGet.stdout.trim()) {
        have = configGet.stdout.trim().split("\n").pop()!.trim();
        source = "db";
      }
    }
    if (have === undefined) {
      if (brain.initialized && isServerAnswering && !SCHEMA_SIZING_KEYS.includes(key)) unverified.push(`${key} (not in the file plane; the database is not read while the server runs)`);
      else mismatched.push(`${key}: not set (want ${want})`);
    } else if (String(have) !== String(want)) mismatched.push(`${key}: ${have} [${source}] (want ${want})`);
    else matched.push(key);
  }
  const isOk = brain.initialized && mismatched.length === 0 && unverified.length === 0;
  const detail = !brain.initialized
    ? "no brain yet"
    : [mismatched.length ? `mismatch: ${mismatched.join("; ")}` : null, unverified.length ? `unverified: ${unverified.join("; ")}` : null, matched.length ? `ok: ${matched.join(", ")}` : null].filter(Boolean).join(" | ");
  const isSizingMismatch = mismatched.some((entry) => SCHEMA_SIZING_KEYS.some((key) => entry.startsWith(`${key}:`)) && !entry.includes("not set"));
  return { isOk, detail, isSizingMismatch };
}

function check(id: string, label: string, isPassed: boolean, detail: string, fix: string | null): DoctorCheck {
  return { id, label, ok: isPassed, detail, fix: isPassed ? null : fix };
}

function configCheck(ctx: Ctx): DoctorCheck {
  const path = configPath(ctx.stateDir);
  const configRead = readJsonObject(path);
  if (configRead.state === "missing") return check("config", "gbrain-dock config.json", true, `${path} not written yet; defaults in use`, null);
  if (configRead.state === "invalid") return check("config", "gbrain-dock config.json", false, `${path} is invalid: ${configRead.error}`, `ask your AI agent to repair the JSON in ${path} (no hand editing needed), then run: gbrain-dock setup --apply`);
  return check("config", "gbrain-dock config.json", true, path, null);
}

const SOURCE_TEXT = { file: "admin file", env: "environment variable" } as const;

/** Each setting an administrator gives this PC and where it comes from; a part that was left out fails the check. */
function adminCheck(ctx: Ctx): DoctorCheck {
  const { file, isFilePresent, entries, problems } = readAdminSettings(ctx.stateDir);
  const saved = readJsonObject(configPath(ctx.stateDir));
  const fixed = fixedSettings(ctx.stateDir);
  const applied = entries.map((entry) => {
    const winner = fixed.find((other) => other.key === entry.key);
    const isOwnValueUsed = !winner && saved.state === "ok" && getPointer(saved.value, entry.key.split(".")) !== undefined;
    const state = winner ? (winner === entry || winner.source === entry.source ? (entry.isLocked ? "locked" : "in use") : `replaced by ${SOURCE_TEXT[winner.source]}`) : isOwnValueUsed ? "this PC's config.json wins; lock it to force" : "in use";
    return `${entry.key} = ${JSON.stringify(entry.value)} [${SOURCE_TEXT[entry.source]}, ${state}]`;
  });
  const left = problems.map((problem) => `ignored ${problem.key ?? "file"}: ${problem.reason} (${problem.where})`);
  const detail = [...applied, ...left].join("; ") || (isFilePresent ? `${file}: no settings` : "none");
  return check("admin-settings", "administrator settings", !problems.length, detail, `correct ${file} or the GBRAIN_DOCK_SET_ variable (an administrator does this)`);
}

function caFileCheck(ctx: Ctx): DoctorCheck {
  const ca = ctx.config.paths.caFile;
  if (!ca) return check("ca-file", "CA bundle (TLS interception)", true, "not set", null);
  return check("ca-file", "CA bundle (TLS interception)", existsSync(ca), existsSync(ca) ? `${ca} (passed as NODE_EXTRA_CA_CERTS)` : `${ca} does not exist`, "gbrain-dock config --set paths.caFile=<existing .pem> --apply");
}

async function bunCheck(ctx: Ctx, deps: DoctorDeps): Promise<DoctorCheck> {
  const bun = findBun(ctx);
  const bunVersion = bun ? await (deps.bunVersion ?? ((path: string) => realBunVersion(path, ctx.env as Record<string, string>)))(bun) : null;
  return check("bun", "bun runtime", !!bun, bun ? `${bun}${bunVersion ? ` (${bunVersion})` : ""}` : "bun not found", "install bun (https://bun.sh) or set paths.bun: gbrain-dock config --set paths.bun=<bun.exe> --apply");
}

/** omp/pi start through bun from PATH; the app itself does not need it, so only a fixable gap fails the check. */
async function bunPathCheck(ctx: Ctx, deps: DoctorDeps): Promise<DoctorCheck> {
  const label = "bun on PATH (omp/pi)";
  try {
    const plan = await planBunPath(ctx, deps.bunPath);
    // macOS and Linux: the PATH is not edited by gbrain-dock, so the plan carries the step to do by hand.
    if (plan.reason === "not_supported") return check("bun-path", label, false, plan.detail, plan.manual ?? null);
    return check("bun-path", label, plan.change !== "add", plan.change === "add" ? `bun is not on PATH (omp/pi cannot start it); ${plan.dir} would be added` : plan.detail, `${CLI_NAME} setup --apply  (adds the bun folder to the user PATH)`);
  } catch (e) {
    // The registry could not be read: report it without failing the whole doctor.
    return check("bun-path", label, true, `not checked: ${e instanceof Error ? e.message : String(e)}`, null);
  }
}

const RUNTIME_FIX = "install the Microsoft Edge WebView2 Runtime (Evergreen, from Microsoft or your software center), then open the app again";

/** The management window: the WebView2 Runtime, and whether the last open ended in the app window or in a fallback. */
async function appWindowCheck(ctx: Ctx, deps: DoctorDeps): Promise<DoctorCheck> {
  const label = "app window";
  if (process.platform !== "win32" && !deps.windowRuntime) return check("app-window", label, true, "not checked (Windows only)", null);
  const runtime = await (deps.windowRuntime ?? (() => webviewRuntime()))();
  const fallback = readWindowFallback(ctx);
  if (runtime.state === "missing") {
    const shown = fallback ? `; the UI is shown in the ${fallback.mode === "edge-app" ? "Edge app window" : "browser"}` : "";
    return check("app-window", label, false, `the Microsoft Edge WebView2 Runtime is not installed${shown}`, RUNTIME_FIX);
  }
  if (fallback) {
    const shown = fallback.mode === "edge-app" ? "Edge app window" : "browser";
    return check("app-window", label, false, `the last open used the ${shown} (${fallback.at}): ${fallback.reason}`, `run "${CLI_NAME} ui-window" in a terminal to see the error, then open the app again; log: ${windowLogPath(ctx)}`);
  }
  const record = readWindowRecord(ctx);
  const runtimeText = runtime.version ? `WebView2 Runtime ${runtime.version}` : "WebView2 Runtime not checked";
  return check("app-window", label, true, record ? `${runtimeText}; last window: WebView2 (${record.startedAt})` : `${runtimeText}; no window opened yet`, null);
}

function gbrainCheck(ctx: Ctx, isLocated: boolean): DoctorCheck {
  const cli = findGbrainCli(ctx);
  const gbrainVersion = cli ? gbrainVersionFromCli(cli) : null;
  return check("gbrain", "gbrain CLI", isLocated, cli ? `${cli}${gbrainVersion ? ` (${gbrainVersion})` : ""}` : "gbrain is not installed", `gbrain-dock setup --install --apply  (bun install -g ${ctx.config.gbrain.pinnedRef})`);
}

/** Server health, plus whether it answers at all (the AI check needs that). */
async function serverCheck(ctx: Ctx, deps: DoctorDeps): Promise<{ check: DoctorCheck; isAnswering: boolean }> {
  const fetchImpl = deps.fetch;
  const health = await probeHealth(ctx.config.port, { fetch: fetchImpl, host: ctx.config.bind });
  const isSupervised = health.ok ? await (deps.supervised ?? (async () => !!(await connectEngine(ctx, { fetch: fetchImpl }))))() : false;
  const detail = health.ok
    ? `healthy (gbrain ${health.version})${isSupervised ? ", supervised by gbrain-dock serve" : ", not started by gbrain-dock serve"}`
    : health.answered
      ? "the port answers but /health is not ok"
      : "not running";
  return { check: check("server", `gbrain server on port ${ctx.config.port}`, health.ok, detail, "gbrain-dock serve"), isAnswering: health.answered };
}

async function aiCheck(ctx: Ctx, gbrain: GbrainRunner, brain: BrainInfo, isLocated: boolean, isServerAnswering: boolean): Promise<DoctorCheck> {
  const ai = await checkAiSettings(ctx, gbrain, brain, isLocated, isServerAnswering);
  const fix = ai.isSizingMismatch ? `the embedding model is fixed at init; preview a migration: gbrain migrate embeddings --to ${ctx.config.ai.embeddingModel} --dry-run` : "gbrain-dock setup --apply";
  return check("ai-config", "gbrain AI settings", ai.isOk, ai.detail, fix);
}

async function networkChecks(ctx: Ctx, fetchImpl: FetchLike | undefined): Promise<DoctorCheck[]> {
  const { url, embeddingModel } = ctx.config.ollama;
  const llm = await llmReachCheck(ctx, fetchImpl);
  // Embeddings off: no Ollama is needed, so nothing is probed and nothing fails
  if (!ctx.config.ai.isEmbeddingEnabled || readBrainEmbedding(ctx)?.isDisabled) return [check("embeddings", "embeddings", true, "off (started without embeddings; search by words only)", "gbrain-dock embedding set --recommended --apply"), llm];
  const ollama = await probeOllama(url, embeddingModel, { fetch: fetchImpl });
  const modelDetail = ollama.reachable ? (ollama.model ? "present" : `missing (have: ${ollama.models.join(", ") || "none"})`) : "Ollama not reachable";
  return [
    check("ollama", "Ollama", ollama.reachable, ollama.reachable ? `${url} answers` : `${url} does not answer`, "start Ollama (ollama serve); if missing: gbrain-dock setup prints the install steps"),
    check("ollama-model", `embedding model ${embeddingModel}`, ollama.model, modelDetail, `ollama pull ${embeddingModel}`),
    llm,
  ];
}

/** The chosen LLM's endpoint answers (any HTTP status); claude-cli: the claude binary is found. No tokens are spent. */
async function llmReachCheck(ctx: Ctx, fetchImpl: FetchLike | undefined): Promise<DoctorCheck> {
  const provider = ctx.config.ai.provider;
  if (provider === null) return check("llm", "LLM provider", true, "none (optional): search and import work, summaries are off", "gbrain-dock config --set ai.provider=<id> --apply");
  if (!isProvider(provider)) return check("llm", "LLM provider", false, `unknown provider ${String(provider)}`, "choose one on the onboarding page, or: gbrain-dock config --set ai.provider=<id> --apply");
  const label = `LLM (${PROVIDERS[provider].label.split(" (")[0]}, ${ctx.config.ai.model || "no model"})`;
  if (provider === "claude-cli") {
    const bin = ctx.config.ai.claudeBin || Bun.which("claude", { PATH: ctx.env.PATH ?? ctx.env.Path ?? "" });
    return check("llm", label, !!bin, bin ? `claude found: ${bin}` : "claude not found on PATH", "install Claude Code and sign in (claude), or set ai.claudeBin");
  }
  const base = effectiveBaseUrl(ctx.config)!;
  const probe = await probeReachable(provider === "ollama" ? `${base}/api/tags` : base, { fetch: fetchImpl });
  return check("llm", label, probe.reachable, probe.reachable ? `${base} answers (HTTP ${probe.status})` : `${base} not reachable`, "check the network, network.proxy and paths.caFile; the connection test on the onboarding page sends one real request");
}

/** Secrets are checked for presence only. */
function secretChecks(ctx: Ctx): DoctorCheck[] {
  const hasApiKey = hasSecret(ctx, "api-key");
  const hasToken = hasSecret(ctx, "mcp-token");
  const needsKey = providerNeedsKey(ctx.config);
  return [
    check("api-key", "LLM API key", hasApiKey || !needsKey, hasApiKey ? `stored (${SECRET_STORE})` : needsKey ? "not stored" : "not needed by this provider", "gbrain-dock setup --api-key-file <file> --apply  (or --api-key-stdin)"),
    check("mcp-token", "MCP bearer token", hasToken, hasToken ? `stored (${SECRET_STORE})` : "not stored", "gbrain-dock setup --apply  (issues gbrain auth create " + ctx.config.gbrain.tokenName + ")"),
  ];
}

export async function runDoctor(ctx: Ctx, deps: DoctorDeps = {}): Promise<DoctorReport> {
  const gbrain = deps.gbrain ?? makeGbrainRunner(ctx);
  const isLocated = !!gbrain.locate();
  const checks: DoctorCheck[] = [configCheck(ctx), adminCheck(ctx), caFileCheck(ctx), await bunCheck(ctx, deps), await bunPathCheck(ctx, deps), gbrainCheck(ctx, isLocated)];
  const server = await serverCheck(ctx, deps);
  const brain = inspectBrain(ctx);
  checks.push(server.check, check("brain", "gbrain brain", brain.initialized, brain.detail, "gbrain-dock setup --apply  (runs gbrain init --pglite)"));
  checks.push(await aiCheck(ctx, gbrain, brain, isLocated, server.isAnswering));
  checks.push(...(await networkChecks(ctx, deps.fetch)), ...(await networkSettingChecks(ctx)), ...secretChecks(ctx), await appWindowCheck(ctx, deps));
  const failed = checks.filter((entry) => !entry.ok).length;
  return { ok: failed === 0, passed: checks.length - failed, failed, checks };
}

export async function doctorCommand(ctx: Ctx, _args: ParsedArgs, deps: DoctorDeps = {}): Promise<CommandResult> {
  const report = await runDoctor(ctx, deps);
  const hctx = await makeHarnessCtx(ctx);
  const probes = await Promise.all(HARNESSES.flatMap(tool => tool.detect(hctx).map(async target => {
    const live = await liveMcp((await tool.status(hctx, target)).findings);
    return check("mcp-" + tool.id + "-" + target.id, tool.label, live !== "broken", m("mcp." + live), m("mcp.broken"));
  })));
  report.checks.push(...probes);
  report.failed += probes.filter(p => !p.ok).length;
  report.passed = report.checks.length - report.failed;
  report.ok = !report.failed;
  const firstFix = report.checks.find((check) => !check.ok)?.fix ?? null;
  return ok("doctor", report.ok ? "healthy" : "issues", report, { next: firstFix });
}
