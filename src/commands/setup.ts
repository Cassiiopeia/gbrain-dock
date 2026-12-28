// gbrain-dock setup [--api-key-file <path> | --api-key-stdin] [--docs <dir;dir>] [--ca-file <pem>] [--install] [--autostart] [--apply [--silent]]
// Without --apply it prints the plan. With --apply it writes config.json, stores the API key, initializes the brain,
// writes the gbrain AI settings and issues the MCP token. Steps that need the brain to themselves run as one
// maintenance-queue job when `gbrain-dock serve` is running (the CLI then delegates to the engine API), else directly.
// --silent is --install for software distribution (commands below).
// --install also installs what is missing, in order: bun, gbrain, Ollama, the embedding model.

import { m } from "../core/i18n.ts";
import { runRecordedStep, startAction } from "../core/action-log.ts";
import { writeDockConfig } from "../core/config-write.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyAutostart, planAutostart, type AutostartPlan, type RegRunner } from "../core/autostart.ts";
import { assertSettable, removeCustomSetupKeys } from "../core/custom-setup.ts";
import { brainConfigPath, inspectBrain } from "../core/brain.ts";
import { configPath, type DocsFolder } from "../core/config.ts";
import { isDefaultDocsDecided, plannedDefaultDocsFolder, settleDefaultDocsFolder } from "../core/docs-default.ts";
import { normalizeDocsFolder, pathKey } from "../core/docs-folders.ts";
import { ok, DockError, type CommandResult, type SetupRequest } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { detectIndent, readJsonObject, readText, setPointer, type JsonRead } from "../core/fsutil.ts";
import { findBun, makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { hasSecret, SECRET_STORE, setSecret } from "../core/secrets.ts";
import { isProvider, providerNeedsKey } from "../core/llm.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { probeHealth } from "../serve/probes.ts";
import { applyBunPathStep, applyInstalls, markStep, planBunPathStep, planGbrainInstall, planOllama, type InstallDeps, type SetupStep } from "./setup-install.ts";
import { assertSilentTarget, silentChecked } from "./setup-silent.ts";
import { applyPorts, planPorts, type SetupPortDeps } from "./setup-ports.ts";
import { assertSetupTarget, aiDiff, brainInitArgs, initChosenBrain, issueMcpToken, writeBrainAi } from "./setup-brain.ts";
import { errorMessage } from "../core/errors.ts";
import { redactText } from "../core/redact.ts";

export { parseAuthToken } from "./setup-brain.ts";
export type { SetupStep } from "./setup-install.ts";

export type Exclusive = <T>(label: string, fn: () => Promise<T>) => Promise<T>;

export interface SetupDeps extends SetupPortDeps, InstallDeps {
  gbrain?: GbrainRunner;
  /** Set when running inside the supervisor: runs fn as a maintenance-queue job. */
  exclusive?: Exclusive;
  /** Engine client to delegate --apply to (null: none running; undefined: detect). */
  engine?: EngineClient | null;
  readStdin?: () => Promise<string>;
  reg?: RegRunner;
}

export interface SetupOptions {
  autostart?: boolean;
}

function splitList(text: string): string[] {
  return text
    .split(/[;\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export interface SetupRun {
  steps: SetupStep[];
  pending: boolean;
  failed: boolean;
}

/** --docs paths as entries: a path already registered keeps its source and extensions, a new one gets the defaults. */
function requestedDocsFolders(ctx: Ctx, paths: string[]): DocsFolder[] {
  const out: DocsFolder[] = [];
  for (const path of paths) {
    const known = ctx.config.docsFolders.find((entry) => pathKey(entry.path) === pathKey(path));
    const entry = known ?? normalizeDocsFolder(path, ctx.config.ingest.source);
    if (entry && !out.some((item) => pathKey(item.path) === pathKey(entry.path))) out.push(entry);
  }
  return out;
}

interface ConfigPlan {
  step: SetupStep;
  file: string;
  read: JsonRead;
  /** The docs folder list to write, when it changes. */
  docsFolders: DocsFolder[] | null;
  /** The default <home>\gbrain entry this setup adds (first install only). */
  defaultDocs: DocsFolder | null;
}

function planConfig(ctx: Ctx, request: SetupRequest): ConfigPlan {
  const file = configPath(ctx.stateDir);
  const read = readJsonObject(file);
  if (read.state === "invalid") throw new DockError("config_invalid", `${file} is invalid: ${read.error}`, `fix or delete ${file}`);
  if (request.caFile !== undefined) assertSettable(ctx.stateDir, ["paths", "caFile"], request.caFile);
  if (request.caFile && !existsSync(request.caFile)) throw new DockError("ca_file_missing", m("setup.error.caFileMissing", { file: request.caFile }));
  const changes: string[] = [];
  if (read.state === "missing") changes.push("create with defaults");
  const requested = request.docsFolders ? requestedDocsFolders(ctx, request.docsFolders) : null;
  const defaultDocs = plannedDefaultDocsFolder(ctx, requested ?? ctx.config.docsFolders);
  let docsFolders = requested && JSON.stringify(requested) !== JSON.stringify(ctx.config.docsFolders) ? requested : null;
  if (defaultDocs) docsFolders = [...(docsFolders ?? ctx.config.docsFolders), defaultDocs];
  if (docsFolders) changes.push(`docsFolders = ${docsFolders.map((entry) => entry.path).join("; ")}${defaultDocs ? " (default folder, created)" : ""}`);
  if (request.caFile !== undefined && request.caFile !== ctx.config.paths.caFile) changes.push(`paths.caFile = ${request.caFile ?? "null"}`);
  const step: SetupStep = changes.length
    ? { id: "config", label: "gbrain-dock config.json", kind: "write", detail: `${file}: ${changes.join(", ")}` }
    : { id: "config", label: "gbrain-dock config.json", kind: "none", detail: `${file} is up to date` };
  return { step, file, read, docsFolders, defaultDocs };
}

function planApiKey(ctx: Ctx, request: SetupRequest): SetupStep {
  const isKeyStored = hasSecret(ctx, "api-key");
  if (request.apiKey) return { id: "api-key", label: "LLM API key", kind: "write", detail: isKeyStored ? `replace the stored key (${SECRET_STORE})` : `store the key (${SECRET_STORE})` };
  if (isKeyStored) return { id: "api-key", label: "LLM API key", kind: "none", detail: "stored" };
  if (!providerNeedsKey(ctx.config)) return { id: "api-key", label: "LLM API key", kind: "none", detail: isProvider(ctx.config.ai.provider) ? "not needed by this provider" : "choose a provider first" };
  return { id: "api-key", label: "LLM API key", kind: "manual", detail: "not stored", command: "gbrain-dock setup --api-key-file <file> --apply  (or --api-key-stdin)" };
}

/** Brain init, AI settings and MCP token: the steps that need the brain to themselves. */
function planBrain(ctx: Ctx, willHaveGbrain: boolean): SetupStep[] {
  const steps: SetupStep[] = [];
  const brain = inspectBrain(ctx);
  if (!brain.initialized) {
    if (brain.configFile.state === "invalid") {
      steps.push({ id: "brain-init", label: "gbrain brain", kind: "manual", detail: brain.detail, command: `fix ${brainConfigPath(ctx)}` });
    } else {
      // Same choice as initChosenBrain, so the plan names the brain that will be made
      const { newBrain, url } = ctx.config.database;
      const server = newBrain === "private" ? "<private server URL>" : newBrain === "existing" && url ? redactText(url) : undefined;
      steps.push({
        id: "brain-init",
        label: "gbrain brain",
        kind: willHaveGbrain ? "run" : "manual",
        exclusive: true,
        detail: `initialize a ${server ? "PostgreSQL" : "PGLite"} brain in ${join(ctx.gbrainHome, ".gbrain")}`,
        command: `gbrain ${brainInitArgs(ctx.config, server).join(" ")}`,
      });
    }
  }
  const diff = brain.initialized ? aiDiff(ctx) : { change: { "provider_base_urls.openai": ctx.config.ai.baseUrl }, sizing: [], before: {} as Record<string, string> };
  if (diff.sizing.length) {
    steps.push({
      id: "embedding-model",
      label: "embedding model of the brain",
      kind: "manual",
      detail: `the brain was initialized with another embedding model (${diff.sizing.join("; ")}); changing it is a re-embed migration`,
      command: `gbrain migrate embeddings --to ${ctx.config.ai.embeddingModel} --dry-run`,
    });
  }
  const aiKeys = Object.keys(diff.change);
  steps.push(
    aiKeys.length
      ? { id: "ai-config", label: "gbrain AI settings", kind: "write", exclusive: true, detail: `${brainConfigPath(ctx)}: ${aiKeys.map((key) => `${key} = ${diff.change[key]}${key in diff.before ? ` (replaces ${redactText(diff.before[key]!)})` : ""}`).join(", ")}` }
      : { id: "ai-config", label: "gbrain AI settings", kind: "none", detail: "chat, expansion and base URL already set" },
  );
  steps.push(
    hasSecret(ctx, "mcp-token")
      ? { id: "mcp-token", label: "MCP bearer token", kind: "none", detail: "stored; kept" }
      : {
          id: "mcp-token",
          label: "MCP bearer token",
          kind: willHaveGbrain ? "run" : "manual",
          exclusive: true,
          detail: `issue token "${ctx.config.gbrain.tokenName}" and store it (${SECRET_STORE}); an earlier token with that name is revoked`,
          command: `gbrain auth create ${ctx.config.gbrain.tokenName}`,
        },
  );
  return steps;
}

/** A restart so a new key or CA reaches the server environment, unless an exclusive step restarts it anyway. */
function planServerRestart(ctx: Ctx, request: SetupRequest, isSupervised: boolean, steps: SetupStep[]): SetupStep | null {
  const isEnvChanged = !!request.apiKey || (request.caFile !== undefined && request.caFile !== ctx.config.paths.caFile);
  if (!isSupervised || !isEnvChanged || steps.some((step) => step.exclusive && step.kind !== "manual" && step.kind !== "none")) return null;
  return { id: "server-restart", label: "restart gbrain server", kind: "run", exclusive: true, detail: "the server environment changed (API key or CA file)" };
}

function applyConfig(ctx: Ctx, request: SetupRequest, plan: ConfigPlan): void {
  const { step, file, read, docsFolders, defaultDocs } = plan;
  if (step.kind !== "write") return;
  try {
    const base: Record<string, unknown> = read.state === "ok" ? read.value : (structuredClone(ctx.config) as unknown as Record<string, unknown>);
    // Custom setup values stay in their own file
    if (read.state !== "ok") removeCustomSetupKeys(ctx.stateDir, base);
    if (docsFolders) setPointer(base, ["docsFolders"], docsFolders);
    if (request.caFile !== undefined) setPointer(base, ["paths", "caFile"], request.caFile);
    if (defaultDocs) settleDefaultDocsFolder(ctx, defaultDocs);
    writeDockConfig(ctx, base, { indent: detectIndent(readText(file)) });
    if (docsFolders) ctx.config.docsFolders = docsFolders;
    if (request.caFile !== undefined) ctx.config.paths.caFile = request.caFile;
    markStep(step, "done");
  } catch (e) {
    // Reported in the step's outcome; the remaining steps still run.
    markStep(step, "failed", errorMessage(e));
  }
}

async function applyApiKey(ctx: Ctx, request: SetupRequest, step: SetupStep): Promise<void> {
  if (step.kind !== "write" || !request.apiKey) return;
  try {
    await setSecret(ctx, "api-key", request.apiKey);
    markStep(step, "done");
  } catch (e) {
    // Reported in the step's outcome; the remaining steps still run.
    markStep(step, "failed", errorMessage(e));
  }
}

async function runExclusiveStep(ctx: Ctx, gbrain: GbrainRunner, step: SetupStep): Promise<void> {
  if (step.id === "brain-init") {
    await initChosenBrain(ctx, gbrain);
  } else if (step.id === "ai-config") {
    const change = aiDiff(ctx).change;
    if (Object.keys(change).length) {
      const backup = writeBrainAi(ctx, change);
      if (backup) step.detail += ` (backup: ${backup})`;
    }
  } else if (step.id === "mcp-token") {
    await issueMcpToken(ctx, gbrain);
  }
  // server-restart has no work of its own: the maintenance job around these steps restarts the server.
  markStep(step, "done");
}

/** Runs the exclusive steps in one maintenance job (supervised) or in place, unless another server holds the brain. */
async function applyExclusive(ctx: Ctx, deps: SetupDeps, gbrain: GbrainRunner, steps: SetupStep[], isSupervised: boolean): Promise<void> {
  const exclusiveSteps = steps.filter((step) => step.exclusive && (step.kind === "run" || step.kind === "write"));
  if (!exclusiveSteps.length) return;
  if (!gbrain.locate()) {
    for (const step of exclusiveSteps) markStep(step, "failed", "gbrain is not installed");
    return;
  }
  if (!isSupervised) {
    const health = await probeHealth(ctx.config.port, { fetch: deps.fetch, host: ctx.config.bind });
    if (health.answered) {
      const blocked = `a gbrain server on port ${ctx.config.port} holds the brain and is not supervised by gbrain-dock serve; stop it or run gbrain-dock serve, then re-run setup`;
      for (const step of exclusiveSteps) markStep(step, "failed", blocked);
      return;
    }
  }
  const work = async () => {
    for (const step of exclusiveSteps) {
      try {
        // The runner was bound before the queue acquired its lock.
        assertSetupTarget(ctx);
        await runExclusiveStep(ctx, gbrain, step);
      } catch (e) {
        // Reported in the step's outcome; without a brain the later steps cannot run.
        markStep(step, "failed", errorMessage(e));
        if (step.id === "brain-init") {
          for (const rest of exclusiveSteps) if (!rest.outcome) markStep(rest, "skipped", "brain init failed");
          break;
        }
      }
    }
    return exclusiveSteps.filter((step) => step.outcome === "done").map((step) => step.id);
  };
  try {
    await (deps.exclusive ?? (<T>(_label: string, fn: () => Promise<T>) => fn()))("gbrain-dock setup: " + exclusiveSteps.map((step) => step.id).join(", "), work);
  } catch (e) {
    // The job itself failed (for example the server did not come back): every step it left open fails with that reason.
    for (const step of exclusiveSteps) if (!step.outcome) markStep(step, "failed", errorMessage(e));
  }
}

async function applyAutostartStep(ctx: Ctx, deps: SetupDeps, step: SetupStep | undefined, plan: AutostartPlan | null): Promise<void> {
  if (step?.kind !== "write" || !plan) return;
  try {
    await applyAutostart(ctx, plan, deps.reg);
    markStep(step, "done");
  } catch (e) {
    // Reported in the step's outcome; the remaining steps still run.
    markStep(step, "failed", errorMessage(e));
  }
}

/**
 * Plan (ctx.apply false) or perform setup for one request.
 * `exclusive` runs the brain steps: inside the supervisor it is a queue job; otherwise they run in place.
 */
export async function runSetup(ctx: Ctx, request: SetupRequest, deps: SetupDeps = {}, opts: SetupOptions = {}): Promise<SetupRun> {
  const gbrain = deps.gbrain ?? makeGbrainRunner(ctx);
  const isSupervised = !!deps.exclusive;
  const steps: SetupStep[] = [];

  const config = planConfig(ctx, request);
  const taken = isSupervised ? [] : await planPorts(ctx, deps, config.step, config.file);
  steps.push(config.step);
  steps.push(planApiKey(ctx, request));
  const bun = findBun(ctx);
  const isGbrainLocated = !!gbrain.locate();
  steps.push(...planGbrainInstall(ctx, request, bun, isGbrainLocated));
  steps.push(...(await planOllama(ctx, request, deps)));
  steps.push(await planBunPathStep(ctx, request, bun, deps));
  steps.push(...planBrain(ctx, isGbrainLocated || !!request.installMissing));
  const restart = planServerRestart(ctx, request, isSupervised, steps);
  if (restart) steps.push(restart);
  let autostartPlan: AutostartPlan | null = null;
  if (opts.autostart) {
    autostartPlan = await planAutostart(ctx, true, deps.reg);
    steps.push(
      autostartPlan.change === "none"
        ? { id: "autostart", label: "start at sign-in", kind: "none", detail: "registered" }
        : { id: "autostart", label: "start at sign-in", kind: "write", detail: `${autostartPlan.where} = ${autostartPlan.desired}`, command: autostartPlan.command },
    );
  }

  const pending = steps.some((step) => step.kind === "write" || step.kind === "run");
  if (!ctx.apply) return { steps, pending, failed: false };

  const byId = (id: string) => steps.find((step) => step.id === id);
  for (const step of steps) if (step.kind === "manual") step.outcome = "manual";
  for (const step of steps) if (step.kind === "none") step.outcome = "skipped";
  const action = startAction(ctx, "setup.apply");
  await runRecordedStep(action, "config", () => applyConfig(ctx, request, config));
  // An install that already has folders of its own never gets the default folder, now or later.
  if (!config.defaultDocs && ctx.config.docsFolders.length && !isDefaultDocsDecided(ctx)) settleDefaultDocsFolder(ctx, null);
  await runRecordedStep(action, "ports", () => applyPorts(ctx, deps, config.step, taken));
  await runRecordedStep(action, "api-key", () => applyApiKey(ctx, request, byId("api-key")!));
  await runRecordedStep(action, "installs", () => applyInstalls(ctx, deps, byId, bun));
  await runRecordedStep(action, "bun-path", () => applyBunPathStep(ctx, deps, byId("bun-path")));
  await runRecordedStep(action, "brain", () => applyExclusive(ctx, deps, gbrain, steps, isSupervised));
  await runRecordedStep(action, "autostart", () => applyAutostartStep(ctx, deps, byId("autostart"), autostartPlan));

  for (const step of steps) if (!step.outcome) step.outcome = "skipped";
  const failures = steps.filter((step) => step.outcome === "failed");
  if (failures.length) action.fail(failures.map((step) => `${step.id}: ${step.error}`).join("; "));
  else action.done({ changed: steps.filter((step) => step.outcome === "done").length });
  return { steps, pending, failed: failures.length > 0 };
}

/** Build a SetupRequest from CLI flags. The API key is read from a file or stdin, never from argv. */
export async function setupRequestFromArgs(args: ParsedArgs, deps: Pick<SetupDeps, "readStdin"> = {}): Promise<SetupRequest> {
  const flags = args.flags;
  if (flags["api-key"] !== undefined) throw new DockError("bad_arguments", "the API key is never taken from the command line", "use --api-key-file <path> or --api-key-stdin");
  const request: SetupRequest = {};
  if (typeof flags["api-key-file"] === "string") {
    const path = flags["api-key-file"];
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch {
      // Missing, locked or not permitted: all mean the key cannot be read from that path.
      throw new DockError("api_key_file_unreadable", `cannot read ${path}`);
    }
    request.apiKey = raw.replace(/^﻿/, "").trim();
  } else if (flags["api-key-stdin"] === true) {
    request.apiKey = (await (deps.readStdin ?? (() => Bun.stdin.text()))()).trim();
  }
  if (request.apiKey !== undefined && !request.apiKey) throw new DockError("api_key_empty", "the API key input is empty");
  if (typeof flags.docs === "string") request.docsFolders = splitList(flags.docs);
  if (typeof flags["ca-file"] === "string") request.caFile = flags["ca-file"] === "" || flags["ca-file"] === "none" ? null : flags["ca-file"];
  if (flags.install === true) request.installMissing = true;
  return request;
}

/** The one manual step that leaves the brain unusable for new text: it was built with another embedding model or dimension. */
const EMBEDDING_REBUILD_STEP_ID = "embedding-model";

export function setupResult(run: SetupRun, apply: boolean): CommandResult {
  const payload = { steps: run.steps };
  // Result code when the embedding model of the brain differs (a person has to run the re-embed migration), so no screen reads it as done
  const rebuild = run.steps.find((step) => step.id === EMBEDDING_REBUILD_STEP_ID && step.kind === "manual");
  if (!apply) {
    if (run.pending) return ok("setup", "plan", payload, { next: "gbrain-dock setup --apply" });
    return rebuild ? ok("setup", "needs_embedding_rebuild", payload, { next: rebuild.command }) : ok("setup", "up_to_date", payload);
  }
  const manual = run.steps.find((step) => step.outcome === "manual" || step.outcome === "failed");
  const next = manual?.command ?? (run.failed ? "gbrain-dock doctor" : "gbrain-dock serve");
  if (run.failed) return ok("setup", "partial", payload, { apply: true, next });
  return ok("setup", rebuild ? "needs_embedding_rebuild" : "applied", payload, { apply: true, next: rebuild?.command ?? next });
}

export async function setupCommand(ctx: Ctx, args: ParsedArgs, deps: SetupDeps = {}): Promise<CommandResult> {
  const isSilent = args.flags.silent === true;
  if (isSilent) assertSilentTarget(ctx);
  const request = await setupRequestFromArgs(args, deps);
  if (isSilent) request.installMissing = true;
  const opts: SetupOptions = { autostart: args.flags.autostart === true };
  if (ctx.apply && !deps.exclusive) {
    const engine = deps.engine !== undefined ? deps.engine : await connectEngine(ctx, { fetch: deps.fetch });
    if (engine) {
      // The supervisor owns the brain: it runs the whole apply through its maintenance queue.
      const delegated = await engine.call("POST", "/setup/apply", request);
      if (!opts.autostart || !delegated.ok) return delegated;
      const plan = await planAutostart(ctx, true, deps.reg);
      const step: SetupStep = { id: "autostart", label: "start at sign-in", kind: plan.change === "none" ? "none" : "write", detail: plan.desired ?? "", command: plan.command };
      try {
        await applyAutostart(ctx, plan, deps.reg);
        step.outcome = plan.change === "none" ? "skipped" : "done";
      } catch (e) {
        // Reported as a failed autostart step next to the delegated result.
        step.outcome = "failed";
        step.error = errorMessage(e);
      }
      (delegated.data as { steps: SetupStep[] }).steps.push(step);
      return silentChecked(delegated, isSilent);
    }
  }
  return silentChecked(setupResult(await runSetup(ctx, request, deps, opts), ctx.apply), isSilent);
}
