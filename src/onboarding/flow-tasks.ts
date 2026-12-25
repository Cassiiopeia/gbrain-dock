// The install flow's steps bound to a running `gbrain-dock serve`: the four install steps (bun, gbrain, Ollama, model) plus
// the engine-side work around them (ports, brain, database, server start, harness connections, sign-in start).
// Each step checks first and reports skipped when there is nothing to do; check() is what the health watch runs.
// Ollama and the embedding model are optional: gbrain serves keyword search without them, so their failure does not
// stop the flow. Details are shown to the user as they are, in the configured language.

import { isBrainDatabaseOff, isPrivateServerSetUp, isStoppedByUser, privateServerState } from "../database/private-server.ts";
import { lastServerError, startWithDock } from "../database/private-server-with-dock.ts";
import { join } from "node:path";
import { ensureDefaultAutostart, isAutostartEnabled, readAutostartChoice, type RegRunner } from "../core/autostart.ts";
import { applyBunPath, planBunPath, type BunPathDeps } from "../core/bun-path.ts";
import { inspectBrain } from "../core/brain.ts";
import { loadConfig, managesOllama } from "../core/config.ts";
import type { CommandResult } from "../core/contract.ts";
import { gbrainHomeOf, type Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { hasSecret } from "../core/secrets.ts";
import { isBrainConfigDamaged } from "./set-up-state.ts";
import { readShellPath, type ShellPathDeps } from "../core/shell-path.ts";
import { harnessCommand } from "../commands/harness.ts";
import { runSetup, type Exclusive } from "../commands/setup.ts";
import { isTakenByOther } from "../serve/port-assign.ts";
import { probeHealth, probeOllama, type FetchLike } from "../serve/probes.ts";
import type { ServerSnapshot } from "../serve/server.ts";
import { bunStep } from "./steps/bun.ts";
import { gbrainInstallStep } from "./steps/gbrain-install.ts";
import { modelStep } from "./steps/model.ts";
import { readBrainHolder } from "../serve/brain-holder.ts";
import { existingGbrainServerHold } from "./existing-gbrain-hold.ts";
import { ollamaStep } from "./steps/ollama.ts";
import { applyRepoint, clearPendingRepoint, IMPORT_FOLDER_NAME, readPendingRepoint } from "./brain-repoint.ts";
import type { FlowTask, OnboardingStep, StepProgress, StepResult } from "./types.ts";
import { labels, m } from "../core/i18n.ts";

export interface FlowServices {
  /** The supervisor's own context; its config is refreshed from config.json before each step. */
  ctx: Ctx;
  fetch?: FetchLike;
  exclusive: Exclusive;
  server: { snapshot(): ServerSnapshot; startOutcome?(): { attempt: number; givenUp: string | null } };
  restartServer: (label: string) => void;
  ollama?: { start(): Promise<void>; snapshot(): { state: string; userStopped: boolean } };
  reg?: RegRunner;
  /** One line of the install log: what was tried, which registry answered, why an install failed (gbrain-server.log, tag onboarding). */
  log?: (line: string) => void;
  /** The user PATH the bun step registers the bun folder in (tests pass an in-memory store). */
  bunPath?: BunPathDeps;
  /** macOS: whether omp/pi find bun (tests pass the platform and the shell's answer). */
  shellPath?: ShellPathDeps;
  /** Install steps (tests pass stubs). */
  steps?: Partial<Record<"bun" | "gbrain-install" | "ollama" | "ollama-model", OnboardingStep>>;
  harness?: (ctx: Ctx, apply: boolean) => Promise<CommandResult>;
  serveTimeoutMs?: number;
  pollMs?: number;
}

/** config.json as it is now, keeping the ports and bind address this supervisor runs with. */
export function refreshConfig(ctx: Ctx): void {
  const { port, bind, uiPort } = ctx.config;
  Object.assign(ctx.config, loadConfig(ctx.stateDir), { port, bind, uiPort });
  ctx.gbrainHome = gbrainHomeOf(ctx.config, ctx.isolated, ctx.home, ctx.env);
}

function applyCtx(svc: FlowServices): Ctx {
  refreshConfig(svc.ctx);
  return { ...svc.ctx, apply: true, config: structuredClone(svc.ctx.config) };
}

const realHarness = (ctx: Ctx, apply: boolean) => harnessCommand({ ...ctx, apply }, { action: "apply", onlyConnected: true });

const SERVER_STATE: Record<string, string> = labels({ running: "flow-tasks.01", starting: "flow-tasks.02", maintenance: "flow-tasks.03", stopped: "flow-tasks.04", failed: "flow-tasks.05" });
const serverState = (state: string) => SERVER_STATE[state] ?? state;

interface InstallTaskOptions {
  after?: (ctx: Ctx) => Promise<string | null>;
  /** Health check on top of the step's own check (e.g. Ollama installed but stopped). */
  alive?: (ctx: Ctx) => Promise<StepResult | null>;
  optional?: boolean;
}

/**
 * omp/pi start through `bun` from PATH: puts the managed bun folder on the user PATH when no bun is reachable.
 * Never fails the bun step (the app itself runs without it): a problem is reported in the step's detail.
 */
async function ensureBunOnPath(svc: FlowServices, ctx: Ctx): Promise<string | null> {
  try {
    const plan = await planBunPath(ctx, svc.bunPath);
    const result = await applyBunPath(ctx, plan, svc.bunPath);
    if (result.changed) svc.log?.(`install: ${result.detail}`);
    return result.changed ? m("flow-tasks.bunPathAdded", { dir: plan.dir }) : null;
  } catch (e) {
    // The app itself runs without PATH: the bun step still succeeds and the problem shows in its detail.
    svc.log?.(`install: adding bun to the user PATH failed: ${errorMessage(e)}`);
    return m("flow-tasks.bunPathFailed", { error: errorMessage(e) });
  }
}

/** One install step: check, install with progress when missing, check again. */
function installTask(svc: FlowServices, id: FlowTask["id"], labelKey: string, step: OnboardingStep, opts: InstallTaskOptions = {}): FlowTask {
  const { after, alive } = opts;
  return {
    id,
    get label() { return m(labelKey); },
    get manual() { return typeof step.manual === "function" ? step.manual(applyCtx(svc)) : step.manual; },
    ...(opts.optional ? { optional: true } : {}),
    async check() {
      const result = await step.check(applyCtx(svc));
      return (result.ok && alive ? await alive(applyCtx(svc)) : null) ?? result;
    },
    async run(report: (progress: StepProgress) => void) {
      const ctx = applyCtx(svc);
      const before = await step.check(ctx);
      let detail = before.detail;
      if (!before.ok) {
        const installed = await step.install(ctx, { onProgress: report, log: svc.log ? (line) => svc.log!(`install: ${line}`) : undefined });
        if (!installed.ok) return installed;
        const again = await step.check(applyCtx(svc));
        if (!again.ok) return { ok: false, detail: `${installed.detail}; ${m("flow-tasks.06")}${again.detail}` };
        detail = installed.detail;
      }
      const note = after ? await after(applyCtx(svc)) : null;
      return { ok: true, detail: note ? `${detail}; ${note}` : detail, skipped: before.ok && !note };
    },
  };
}

/** Starts gbrain-dock's own Ollama when it manages one and nothing answers yet. */
async function startOllama(svc: FlowServices, ctx: Ctx): Promise<string | null> {
  if (!svc.ollama || !managesOllama(ctx.config) || svc.ollama.snapshot().userStopped) return null;
  if ((await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: svc.fetch })).reachable) return null;
  await svc.ollama.start();
  return `${m("flow-tasks.07", { state: serverState(svc.ollama.snapshot().state) })}`;
}

/** gbrain-dock's own Ollama is installed but neither runs nor answers: the health watch repairs it (the flow starts it). */
async function ollamaAlive(svc: FlowServices, ctx: Ctx): Promise<StepResult | null> {
  if (!svc.ollama || !managesOllama(ctx.config) || svc.ollama.snapshot().state === "running" || svc.ollama.snapshot().userStopped) return null;
  const probe = await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: svc.fetch });
  if (probe.reachable) return null;
  return { ok: false, detail: `${m("flow-tasks.08", { state: serverState(svc.ollama.snapshot().state), url: ctx.config.ollama.url })}` };
}

function checkTask(svc: FlowServices, steps: OnboardingStep[]): FlowTask {
  return {
    id: "check",
    get label() { return m("flow-tasks.09"); },
    manual: "gbrain-dock doctor",
    async run() {
      const ctx = applyCtx(svc);
      const missing: string[] = [];
      for (const step of steps) if (!(await step.check(ctx)).ok) missing.push(step.label);
      if (!inspectBrain(ctx).initialized) missing.push("brain");
      if (svc.server.snapshot().state !== "running") missing.push(m("flow-tasks.10"));
      return { ok: true, detail: missing.length ? `${m("flow-tasks.11")}${missing.join(", ")}` : m("flow-tasks.12") };
    },
  };
}

function portsTask(svc: FlowServices): FlowTask {
  return {
    id: "ports",
    get label() { return m("flow-tasks.13"); },
    manual: "gbrain-dock config --set port=<free port> --apply  (web UI: uiPort)",
    async run() {
      const ctx = applyCtx(svc);
      const snapshot = svc.server.snapshot();
      const ui = `${m("flow-tasks.14")}${ctx.config.uiPort}`;
      if (snapshot.state === "running") return { ok: true, detail: `gbrain ${snapshot.port}, ${ui}`, skipped: true };
      const isTaken = (await isTakenByOther(ctx, snapshot.port)) && !(await probeHealth(snapshot.port, { fetch: svc.fetch, host: ctx.config.bind })).answered;
      return { ok: true, detail: isTaken ? `${m("flow-tasks.15", { port: snapshot.port })}${ui}` : `gbrain ${snapshot.port}, ${ui}` };
    },
  };
}

const BRAIN_STEPS: Record<string, string> = labels({ config: "flow-tasks.16", "brain-init": "flow-tasks.17", "ai-config": "flow-tasks.18", "mcp-token": "flow-tasks.19", "server-restart": "flow-tasks.20" });

function brainTask(svc: FlowServices): FlowTask {
  return {
    id: "brain",
    get label() { return m("flow-tasks.21"); },
    manual: "gbrain-dock setup --apply  (brain init, gbrain AI settings, MCP token)",
    async check() {
      const ctx = applyCtx(svc);
      if (isBrainConfigDamaged(ctx)) return { ok: false, detail: m("flow-tasks.brainConfigDamaged"), isConfigDamaged: true };
      if (!inspectBrain(ctx).initialized) return { ok: false, detail: m("flow-tasks.22") };
      return hasSecret(ctx, "mcp-token") ? { ok: true, detail: m("flow-tasks.23") } : { ok: false, detail: m("flow-tasks.24") };
    },
    async run() {
      const run = await runSetup(applyCtx(svc), {}, { fetch: svc.fetch, exclusive: svc.exclusive });
      const steps = run.steps.filter((step) => step.id in BRAIN_STEPS);
      const failed = steps.filter((step) => step.outcome === "failed");
      if (failed.length) return { ok: false, detail: failed.map((step) => `${BRAIN_STEPS[step.id]} ${m("flow-tasks.25")}${step.error ?? m("flow-tasks.62")}`).join("; ") };
      const done = steps.filter((step) => step.outcome === "done");
      return { ok: true, detail: done.length ? `${m("flow-tasks.26")} ${done.map((step) => BRAIN_STEPS[step.id]).join(", ")}` : m("flow-tasks.27"), skipped: !done.length };
    },
  };
}

/** Why no server will come up: the person's own server by name when one holds the brain, else the server's reason. */
function givenUpDetail(ctx: Ctx, reason: string): string {
  const holder = readBrainHolder(ctx);
  if (holder?.isHttp) return m("flow-tasks.serverHeldByOwn", { pid: holder.pid, port: holder.port ?? "?" });
  if (existingGbrainServerHold(ctx)) return m("flow-tasks.serverHeld");
  return `${m("flow-tasks.34")}${reason}`;
}

/** Dock's own PostgreSQL, ahead of the gbrain server that reads from it. */
function databaseTask(svc: FlowServices): FlowTask {
  let isFailureSeen = false;
  let isOffSeen = false;
  const off = (): StepResult => ({ ok: true, isOffByUser: true, detail: m("flow-tasks.databaseOffByUser") });
  const databaseState = (error: string | null, isRunning: boolean): StepResult => (isRunning ? { ok: true, detail: m("flow-tasks.databaseRunning") } : { ok: false, detail: error ? `${m("flow-tasks.databaseStopped")}: ${error}` : m("flow-tasks.databaseStopped") });
  return {
    id: "database",
    get label() { return m("flow-tasks.database"); },
    manual: "gbrain-dock private-server start --apply",
    isAbsent: () => !isPrivateServerSetUp(svc.ctx),
    isOutdated: () => isFailureSeen !== (lastServerError() !== null) || isOffSeen !== isStoppedByUser(svc.ctx),
    async check() {
      isFailureSeen = lastServerError() !== null;
      isOffSeen = isStoppedByUser(svc.ctx);
      if (isOffSeen) return off();
      return databaseState(lastServerError(), (await privateServerState(applyCtx(svc))).isRunning);
    },
    async run() {
      await startWithDock(applyCtx(svc));
      if (isStoppedByUser(svc.ctx)) return { ...off(), skipped: true };
      return databaseState(lastServerError(), lastServerError() === null);
    },
  };
}

function serveTask(svc: FlowServices): FlowTask {
  return {
    id: "serve",
    get label() { return m("flow-tasks.28"); },
    manual: 'gbrain-dock serve --tray  (log: <stateDir>/logs/gbrain-server.log), or the tray menu "restart"',
    async check() {
      if (isBrainDatabaseOff(applyCtx(svc))) return { ok: true, isOffByUser: true, detail: m("flow-tasks.serverWaitsForDatabase") };
      const snapshot = svc.server.snapshot();
      const isAlive = snapshot.state === "running" || snapshot.state === "starting" || snapshot.state === "maintenance";
      if (!isAlive) return { ok: false, detail: snapshot.lastError ? `${m("flow-tasks.29", { state: serverState(snapshot.state) })}${snapshot.lastErrorSaid ?? snapshot.lastError}` : `${m("flow-tasks.30")}${serverState(snapshot.state)}` };
      return { ok: true, detail: `${m("flow-tasks.31", { state: serverState(snapshot.state), port: snapshot.port })}` };
    },
    async run(report: (progress: StepProgress) => void) {
      const ctx = applyCtx(svc);
      if (isBrainDatabaseOff(ctx)) return { ok: true, detail: m("flow-tasks.serverWaitsForDatabase"), skipped: true };
      // The server serves keyword search without Ollama, so an Ollama that cannot start does not hold it back.
      const ollama = await startOllama(svc, ctx).catch((e: unknown) => `${m("flow-tasks.32")}${errorMessage(e)}`);
      const running = (port: number, version: string | null) => `${m("flow-tasks.33")}${port}${version ? `, ${version}` : ""})${ollama ? `; ${ollama}` : ""}`;
      const before = svc.server.snapshot();
      if (before.state === "running") return { ok: true, detail: running(before.port, before.version), skipped: !ollama };
      // A maintenance run holds the server on purpose; it starts again when the run ends, so this is not a failure.
      if (before.state === "maintenance") return { ok: true, detail: m("flow-tasks.maintenanceHold"), skipped: true };
      const attempt = svc.server.startOutcome?.().attempt ?? 0;
      // A start already under way counts as this one
      const attemptsBefore = before.state === "starting" ? attempt - 1 : attempt;
      if (before.state !== "starting") svc.restartServer("start gbrain server (install flow)");
      report({ phase: m("flow-tasks.waitingServer"), pct: null });
      const deadline = Date.now() + (svc.serveTimeoutMs ?? 180_000);
      let isLeftStarting = false;
      while (Date.now() < deadline) {
        await Bun.sleep(svc.pollMs ?? 500);
        const now = svc.server.snapshot();
        if (now.state === "running") return { ok: true, detail: running(now.port, now.version) };
        const outcome = svc.server.startOutcome?.();
        if (outcome?.givenUp && outcome.attempt > attemptsBefore) return { ok: false, detail: givenUpDetail(ctx, now.lastErrorSaid ?? outcome.givenUp) };
        if (now.state === "starting" || now.state === "maintenance") isLeftStarting = true;
        if (now.state === "failed" && (now.conflict || isLeftStarting)) return { ok: false, detail: now.lastError ? `${m("flow-tasks.34")}${now.lastErrorSaid ?? now.lastError}` : m("flow-tasks.35") };
      }
      const last = svc.server.snapshot();
      if (last.state === "maintenance") return { ok: true, detail: m("flow-tasks.maintenanceHold"), skipped: true };
      return { ok: false, detail: `${m("flow-tasks.36", { seconds: Math.round((svc.serveTimeoutMs ?? 180_000) / 1000), state: serverState(last.state) })}${last.lastError ? `: ${last.lastErrorSaid ?? last.lastError}` : ""}` };
    },
  };
}

interface HarnessReport {
  plans?: { target: { harness: string; id: string }; steps?: { op: string }[] }[];
  results?: { harness: string; target: string; results: { outcome: string; item?: string; detail?: string }[] }[];
  optedOut?: string[];
}

/** macOS: omp/pi just connected (or connected earlier) cannot start without bun on PATH; says the manual step, never fails. */
async function bunPathNote(svc: FlowServices, ctx: Ctx, data: HarnessReport): Promise<string> {
  const harnesses = [...(data.results ?? []).map((entry) => entry.harness), ...(data.plans ?? []).map((entry) => entry.target.harness)];
  if (!harnesses.some((id) => id === "omp" || id === "pi")) return "";
  const { manual } = await readShellPath(ctx, svc.shellPath);
  return manual ? `; ${m("bunShell.flowNote", { manual })}` : "";
}

function harnessTask(svc: FlowServices): FlowTask {
  const harness = svc.harness ?? realHarness;
  const importFolder = () => join(svc.ctx.stateDir, IMPORT_FOLDER_NAME);
  const optedOutNote = (data: HarnessReport) => (data.optedOut?.length ? ` ${m("flow-tasks.37", { length: data.optedOut.length })}` : "");
  return {
    id: "harness",
    get label() { return m("flow-tasks.38"); },
    get manual() { return m("flow-tasks.39"); },
    async check() {
      // Tools waiting to move to a copied brain keep this step open: their own entry is still in place
      const waiting = readPendingRepoint(importFolder()).length;
      if (waiting) return { ok: false, detail: m("flow-tasks.40", { pending: waiting }) };
      const plan = await harness(applyCtx(svc), false);
      if (!plan.ok) return { ok: false, detail: plan.error?.message ?? plan.code };
      const data = plan.data as HarnessReport;
      const pending = (data.plans ?? []).filter((entry) => entry.steps?.some((step) => step.op !== "skip")).length;
      return plan.code === "plan" ? { ok: false, detail: `${m("flow-tasks.40", { pending })}${optedOutNote(data)}` } : { ok: true, detail: `${m("flow-tasks.41")}${optedOutNote(data)}` };
    },
    async run() {
      // Old entry out and the app's entry in, in one step, now that the server is up
      const waiting = readPendingRepoint(importFolder());
      if (waiting.length) {
        applyRepoint(applyCtx(svc), waiting, importFolder());
        clearPendingRepoint(importFolder());
      }
      const result = await harness(applyCtx(svc), true);
      if (!result.ok) return { ok: false, detail: result.error?.message ?? result.code };
      const data = result.data as HarnessReport;
      const results = data.results ?? [];
      const failed = results.filter((entry) => entry.results.some((step) => step.outcome === "failed"));
      if (failed.length) {
        const reasons = failed.map((entry) => `${entry.harness}:${entry.target} (${entry.results.filter((step) => step.outcome === "failed").map((step) => `${step.item}: ${step.detail}`).join("; ")})`);
        return { ok: false, detail: `${m("flow-tasks.42", { count: failed.length })}${reasons.join(", ")}` };
      }
      if (!results.length) return { ok: true, detail: `${m("flow-tasks.43")}${optedOutNote(data)}${await bunPathNote(svc, applyCtx(svc), data)}`, skipped: true };
      return { ok: true, detail: `${m("flow-tasks.44", { length: results.length, data: optedOutNote(data) })}${await bunPathNote(svc, applyCtx(svc), data)}` };
    },
  };
}

const AUTOSTART_SKIP: Record<string, string> = labels({ isolated: "flow-tasks.45", not_windows: "flow-tasks.46", not_installed: "flow-tasks.47" });

function autostartTask(svc: FlowServices): FlowTask {
  return {
    id: "autostart",
    get label() { return m("flow-tasks.48"); },
    get manual() { return m("flow-tasks.49"); },
    async check(): Promise<StepResult> {
      const ctx = applyCtx(svc);
      const choice = readAutostartChoice(ctx);
      if (ctx.isolated || !choice) return { ok: true, detail: ctx.isolated ? m("flow-tasks.50") : m("flow-tasks.51") };
      if (!choice.enabled) return { ok: true, detail: m("flow-tasks.52") };
      return (await isAutostartEnabled(ctx, svc.reg)) ? { ok: true, detail: m("flow-tasks.53") } : { ok: false, detail: m("flow-tasks.54") };
    },
    async run() {
      const ctx = applyCtx(svc);
      const result = await ensureDefaultAutostart(ctx, { reg: svc.reg });
      if (result.reason === "failed") return { ok: false, detail: `${m("flow-tasks.55")}${result.error ? `: ${result.error}` : ""}` };
      if (result.outcome === "applied") return { ok: true, detail: m("flow-tasks.56") };
      if (result.outcome === "kept") return { ok: true, detail: `${m("flow-tasks.57")} ${result.enabled ? m("flow-tasks.63") : m("flow-tasks.64")}`, skipped: true };
      return { ok: true, detail: `${m("flow-tasks.58", { reason: AUTOSTART_SKIP[result.reason ?? ""] ?? result.reason })}`, skipped: true };
    },
  };
}

export function buildFlowTasks(svc: FlowServices): FlowTask[] {
  const steps = {
    bun: svc.steps?.bun ?? bunStep,
    gbrain: svc.steps?.["gbrain-install"] ?? gbrainInstallStep,
    ollama: svc.steps?.ollama ?? ollamaStep,
    model: svc.steps?.["ollama-model"] ?? modelStep,
  };
  // Large downloads stay a button press; automatic repair may only restart and rewrite what is already there
  const manualOnly = (task: FlowTask): FlowTask => Object.assign(task, { isManualRepairOnly: true });
  return [
    checkTask(svc, [steps.bun, steps.gbrain, steps.ollama, steps.model]),
    portsTask(svc),
    manualOnly(installTask(svc, "bun", "flow-tasks.59", steps.bun, { after: (ctx) => ensureBunOnPath(svc, ctx) })),
    manualOnly(installTask(svc, "gbrain-install", "flow-tasks.60", steps.gbrain)),
    manualOnly(brainTask(svc)),
    manualOnly(installTask(svc, "ollama", "Ollama", steps.ollama, { after: (ctx) => startOllama(svc, ctx), alive: (ctx) => ollamaAlive(svc, ctx), optional: true })),
    manualOnly(installTask(svc, "ollama-model", "flow-tasks.61", steps.model, { optional: true })),
    databaseTask(svc),
    serveTask(svc),
    harnessTask(svc),
    autostartTask(svc),
  ];
}
