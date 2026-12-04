// The install flow's steps bound to a running `gbrain-dock serve`: the four install steps (bun, gbrain, Ollama, model) plus
// the engine-side work around them (ports, brain, server start, harness connections, sign-in start).
// Each step checks first and reports skipped when there is nothing to do; check() is what the health watch runs.
// Ollama and the embedding model are optional: gbrain serves keyword search without them, so their failure does not
// stop the flow. Details are shown to the user as they are, so they are written in Korean.

import { ensureDefaultAutostart, isAutostartEnabled, readAutostartChoice, type RegRunner } from "../core/autostart.ts";
import { inspectBrain } from "../core/brain.ts";
import { loadConfig } from "../core/config.ts";
import type { CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { hasSecret } from "../core/secrets.ts";
import { harnessCommand } from "../commands/harness.ts";
import { runSetup, type Exclusive } from "../commands/setup.ts";
import { isTakenByOther } from "../serve/port-assign.ts";
import { probeHealth, probeOllama, type FetchLike } from "../serve/probes.ts";
import type { ServerSnapshot } from "../serve/server.ts";
import { bunStep } from "./steps/bun.ts";
import { gbrainInstallStep } from "./steps/gbrain-install.ts";
import { modelStep } from "./steps/model.ts";
import { ollamaStep } from "./steps/ollama.ts";
import type { FlowTask, OnboardingStep, StepProgress, StepResult } from "./types.ts";

export interface FlowServices {
  /** The supervisor's own context; its config is refreshed from config.json before each step. */
  ctx: Ctx;
  fetch?: FetchLike;
  exclusive: Exclusive;
  server: { snapshot(): ServerSnapshot };
  restartServer: (label: string) => void;
  ollama?: { start(): Promise<void>; snapshot(): { state: string } };
  reg?: RegRunner;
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
}

function applyCtx(svc: FlowServices): Ctx {
  refreshConfig(svc.ctx);
  return { ...svc.ctx, apply: true, config: structuredClone(svc.ctx.config) };
}

const realHarness = (ctx: Ctx, apply: boolean) => harnessCommand({ ...ctx, apply }, { action: "apply" });

const SERVER_STATE: Record<string, string> = { running: "실행 중", starting: "시작 중", maintenance: "정비 중", stopped: "중지됨", failed: "실패" };
const serverState = (state: string) => SERVER_STATE[state] ?? state;

interface InstallTaskOptions {
  after?: (ctx: Ctx) => Promise<string | null>;
  /** Health check on top of the step's own check (e.g. Ollama installed but stopped). */
  alive?: (ctx: Ctx) => Promise<StepResult | null>;
  optional?: boolean;
}

/** One install step: check, install with progress when missing, check again. */
function installTask(svc: FlowServices, id: FlowTask["id"], label: string, step: OnboardingStep, opts: InstallTaskOptions = {}): FlowTask {
  const { after, alive } = opts;
  return {
    id,
    label,
    manual: step.manual,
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
        const installed = await step.install(ctx, { onProgress: report });
        if (!installed.ok) return installed;
        const again = await step.check(applyCtx(svc));
        if (!again.ok) return { ok: false, detail: `${installed.detail}; 설치 후에도 확인되지 않습니다: ${again.detail}` };
        detail = installed.detail;
      }
      const note = after ? await after(applyCtx(svc)) : null;
      return { ok: true, detail: note ? `${detail}; ${note}` : detail, skipped: before.ok && !note };
    },
  };
}

/** Starts gbrain-dock's own Ollama when it manages one and nothing answers yet. */
async function startOllama(svc: FlowServices, ctx: Ctx): Promise<string | null> {
  if (!svc.ollama || !ctx.config.ollama.manage) return null;
  if ((await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: svc.fetch, timeoutMs: 1500 })).reachable) return null;
  await svc.ollama.start();
  return `Ollama 시작함 (${serverState(svc.ollama.snapshot().state)})`;
}

/** gbrain-dock's own Ollama is installed but neither runs nor answers: the health watch repairs it (the flow starts it). */
async function ollamaAlive(svc: FlowServices, ctx: Ctx): Promise<StepResult | null> {
  if (!svc.ollama || !ctx.config.ollama.manage || svc.ollama.snapshot().state === "running") return null;
  const probe = await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { fetch: svc.fetch, timeoutMs: 1500 });
  if (probe.reachable) return null;
  return { ok: false, detail: `Ollama가 ${serverState(svc.ollama.snapshot().state)} 상태입니다 (${ctx.config.ollama.url} 응답 없음). 의미 검색 꺼짐` };
}

function checkTask(svc: FlowServices, steps: OnboardingStep[]): FlowTask {
  return {
    id: "check",
    label: "점검",
    manual: "gbrain-dock doctor",
    async run() {
      const ctx = applyCtx(svc);
      const missing: string[] = [];
      for (const step of steps) if (!(await step.check(ctx)).ok) missing.push(step.label);
      if (!inspectBrain(ctx).initialized) missing.push("brain");
      if (svc.server.snapshot().state !== "running") missing.push("gbrain 서버");
      return { ok: true, detail: missing.length ? `설치하거나 시작할 항목: ${missing.join(", ")}` : "모든 항목이 준비되어 있습니다" };
    },
  };
}

function portsTask(svc: FlowServices): FlowTask {
  return {
    id: "ports",
    label: "포트 확정",
    manual: "gbrain-dock config --set port=<free port> --apply  (web UI: uiPort)",
    async run() {
      const ctx = applyCtx(svc);
      const snapshot = svc.server.snapshot();
      const ui = `웹 UI ${ctx.config.uiPort}`;
      if (snapshot.state === "running") return { ok: true, detail: `gbrain ${snapshot.port}, ${ui}`, skipped: true };
      const isTaken = (await isTakenByOther(ctx, snapshot.port)) && !(await probeHealth(snapshot.port, { fetch: svc.fetch, host: ctx.config.bind })).answered;
      return { ok: true, detail: isTaken ? `gbrain ${snapshot.port}번을 다른 프로그램이 쓰고 있어 서버를 시작할 때 빈 포트로 옮깁니다, ${ui}` : `gbrain ${snapshot.port}, ${ui}` };
    },
  };
}

const BRAIN_STEPS: Record<string, string> = { config: "설정 파일", "brain-init": "brain 초기화", "ai-config": "AI 설정", "mcp-token": "MCP 토큰", "server-restart": "서버 재시작" };

function brainTask(svc: FlowServices): FlowTask {
  return {
    id: "brain",
    label: "brain 초기화·AI 설정",
    manual: "gbrain-dock setup --apply  (brain init, gbrain AI settings, MCP token)",
    async check() {
      const ctx = applyCtx(svc);
      if (!inspectBrain(ctx).initialized) return { ok: false, detail: "brain이 아직 만들어지지 않았습니다" };
      return hasSecret(ctx, "mcp-token") ? { ok: true, detail: "brain과 MCP 토큰 준비됨" } : { ok: false, detail: "MCP 토큰이 없습니다" };
    },
    async run() {
      const run = await runSetup(applyCtx(svc), {}, { fetch: svc.fetch, exclusive: svc.exclusive });
      const steps = run.steps.filter((step) => step.id in BRAIN_STEPS);
      const failed = steps.filter((step) => step.outcome === "failed");
      if (failed.length) return { ok: false, detail: failed.map((step) => `${BRAIN_STEPS[step.id]} 실패: ${step.error ?? "원인 미상"}`).join("; ") };
      const done = steps.filter((step) => step.outcome === "done");
      return { ok: true, detail: done.length ? `완료: ${done.map((step) => BRAIN_STEPS[step.id]).join(", ")}` : "brain, AI 설정, MCP 토큰이 모두 준비되어 있습니다", skipped: !done.length };
    },
  };
}

function serveTask(svc: FlowServices): FlowTask {
  return {
    id: "serve",
    label: "gbrain 서버 시작",
    manual: 'gbrain-dock serve --tray  (log: <stateDir>/logs/gbrain-server.log), or the tray menu "restart"',
    async check() {
      const snapshot = svc.server.snapshot();
      const isAlive = snapshot.state === "running" || snapshot.state === "starting" || snapshot.state === "maintenance";
      if (!isAlive) return { ok: false, detail: snapshot.lastError ? `gbrain 서버 ${serverState(snapshot.state)}: ${snapshot.lastError}` : `gbrain 서버 ${serverState(snapshot.state)}` };
      return { ok: true, detail: `gbrain 서버 ${serverState(snapshot.state)} (포트 ${snapshot.port})` };
    },
    async run() {
      const ctx = applyCtx(svc);
      // The server serves keyword search without Ollama, so an Ollama that cannot start does not hold it back.
      const ollama = await startOllama(svc, ctx).catch((e: unknown) => `Ollama 시작 실패, 의미 검색 꺼짐: ${errorMessage(e)}`);
      const running = (port: number, version: string | null) => `gbrain 서버 실행 중 (포트 ${port}${version ? `, ${version}` : ""})${ollama ? `; ${ollama}` : ""}`;
      const before = svc.server.snapshot();
      if (before.state === "running") return { ok: true, detail: running(before.port, before.version), skipped: !ollama };
      if (before.state !== "starting") svc.restartServer("start gbrain server (install flow)");
      const deadline = Date.now() + (svc.serveTimeoutMs ?? 180_000);
      let isLeftStarting = false;
      while (Date.now() < deadline) {
        await Bun.sleep(svc.pollMs ?? 500);
        const now = svc.server.snapshot();
        if (now.state === "running") return { ok: true, detail: running(now.port, now.version) };
        if (now.state === "starting" || now.state === "maintenance") isLeftStarting = true;
        if (now.state === "failed" && (now.conflict || isLeftStarting)) return { ok: false, detail: now.lastError ? `gbrain 서버를 시작하지 못했습니다: ${now.lastError}` : "gbrain 서버를 시작하지 못했습니다" };
      }
      const last = svc.server.snapshot();
      return { ok: false, detail: `${Math.round((svc.serveTimeoutMs ?? 180_000) / 1000)}초가 지나도 gbrain 서버가 ${serverState(last.state)} 상태입니다${last.lastError ? `: ${last.lastError}` : ""}` };
    },
  };
}

interface HarnessReport {
  plans?: { target: { harness: string; id: string }; steps?: { op: string }[] }[];
  results?: { harness: string; target: string; results: { outcome: string; item?: string; detail?: string }[] }[];
  optedOut?: string[];
}

function harnessTask(svc: FlowServices): FlowTask {
  const harness = svc.harness ?? realHarness;
  const optedOutNote = (data: HarnessReport) => (data.optedOut?.length ? ` (사용자가 끈 ${data.optedOut.length}개는 그대로 둠)` : "");
  return {
    id: "harness",
    label: "AI 도구 연결",
    manual: "gbrain-dock harness status, then gbrain-dock harness apply --apply  (or the 연결 page of the web UI)",
    async check() {
      const plan = await harness(applyCtx(svc), false);
      if (!plan.ok) return { ok: false, detail: plan.error?.message ?? plan.code };
      const data = plan.data as HarnessReport;
      const pending = (data.plans ?? []).filter((entry) => entry.steps?.some((step) => step.op !== "skip")).length;
      return plan.code === "plan" ? { ok: false, detail: `연결이 필요한 프로필 ${pending}개${optedOutNote(data)}` } : { ok: true, detail: `연결됨${optedOutNote(data)}` };
    },
    async run() {
      const result = await harness(applyCtx(svc), true);
      if (!result.ok) return { ok: false, detail: result.error?.message ?? result.code };
      const data = result.data as HarnessReport;
      const results = data.results ?? [];
      const failed = results.filter((entry) => entry.results.some((step) => step.outcome === "failed"));
      if (failed.length) {
        const reasons = failed.map((entry) => `${entry.harness}:${entry.target} (${entry.results.filter((step) => step.outcome === "failed").map((step) => `${step.item}: ${step.detail}`).join("; ")})`);
        return { ok: false, detail: `${failed.length}개 연결 실패: ${reasons.join(", ")}` };
      }
      if (!results.length) return { ok: true, detail: `새로 연결할 AI 도구가 없습니다${optedOutNote(data)}`, skipped: true };
      return { ok: true, detail: `프로필 ${results.length}개 연결됨${optedOutNote(data)}. 열려 있는 AI 도구는 다시 시작해야 적용됩니다` };
    },
  };
}

const AUTOSTART_SKIP: Record<string, string> = { isolated: "격리 실행", not_windows: "Windows가 아님", not_installed: "gbrain-dock.exe가 설치 위치에 없음" };

function autostartTask(svc: FlowServices): FlowTask {
  return {
    id: "autostart",
    label: "자동 시작",
    manual: "gbrain-dock autostart on --apply  (or the 설정 page of the web UI)",
    async check(): Promise<StepResult> {
      const ctx = applyCtx(svc);
      const choice = readAutostartChoice(ctx);
      if (ctx.isolated || !choice) return { ok: true, detail: ctx.isolated ? "격리 실행: 등록하지 않음" : "아직 선택하지 않음" };
      if (!choice.enabled) return { ok: true, detail: "사용자가 끔" };
      return (await isAutostartEnabled(ctx, svc.reg)) ? { ok: true, detail: "등록됨 (Windows 로그인 시 시작)" } : { ok: false, detail: "켜져 있지만 로그인 시작 항목이 없습니다" };
    },
    async run() {
      const ctx = applyCtx(svc);
      const result = await ensureDefaultAutostart(ctx, { reg: svc.reg });
      if (result.reason === "failed") return { ok: false, detail: `로그인 시 자동 시작을 등록하지 못했습니다${result.error ? `: ${result.error}` : ""}` };
      if (result.outcome === "applied") return { ok: true, detail: "켜짐 (Windows 로그인 시 시작)" };
      if (result.outcome === "kept") return { ok: true, detail: `이전 선택 유지: ${result.enabled ? "켜짐" : "꺼짐"}`, skipped: true };
      return { ok: true, detail: `등록하지 않음 (${AUTOSTART_SKIP[result.reason ?? ""] ?? result.reason})`, skipped: true };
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
  return [
    checkTask(svc, [steps.bun, steps.gbrain, steps.ollama, steps.model]),
    portsTask(svc),
    installTask(svc, "bun", "bun 런타임", steps.bun),
    installTask(svc, "gbrain-install", "gbrain 설치", steps.gbrain),
    brainTask(svc),
    installTask(svc, "ollama", "Ollama", steps.ollama, { after: (ctx) => startOllama(svc, ctx), alive: (ctx) => ollamaAlive(svc, ctx), optional: true }),
    installTask(svc, "ollama-model", "임베딩 모델", steps.model, { optional: true }),
    serveTask(svc),
    harnessTask(svc),
    autostartTask(svc),
  ];
}
