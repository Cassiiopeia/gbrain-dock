// Mock install flow and health watch: the ten engine steps advance with the clock, so the onboarding page and the
// dashboard's repair progress can be developed without installing anything. A stored key containing "fail" makes
// the embedding model step fail whenever a run starts before it (a retry from that step succeeds). The model step is
// optional like in the engine, so the run goes on and ends partial (semantic search off), the screen to develop.

import { flowPct } from "../../onboarding/flow.ts";
import type { EngineAdapter, FlowStepId, FlowStepView, FlowView, HealthItem, HealthView } from "../types.ts";

interface MockStepSpec {
  id: FlowStepId;
  label: string;
  manual: string;
  /** How long the step runs in the mock. */
  ms: number;
  detail: string;
  /** Download phase shown with a percentage while the step runs. */
  phase?: string;
  /** Found already in place: the step ends as skipped. */
  skipped?: boolean;
  /** A failure does not stop the run (Ollama, the embedding model). */
  optional?: boolean;
}

const MOCK_STEPS: MockStepSpec[] = [
  { id: "check", label: "점검", manual: "gbrain-dock doctor", ms: 1200, detail: "설치하거나 시작할 항목: gbrain, Ollama, 임베딩 모델" },
  { id: "ports", label: "포트 확정", manual: "gbrain-dock config --set port=<free port> --apply  (web UI: uiPort)", ms: 600, detail: "gbrain 3131, 웹 UI 3132" },
  { id: "bun", label: "bun 런타임", manual: "install bun (https://bun.sh), or set gbrain-dock config --set paths.bun=<bun.exe> --apply", ms: 600, detail: "준비됨: gbrain-dock.exe 내장 bun 런타임", skipped: true },
  { id: "gbrain-install", label: "gbrain 설치", manual: "bun install -g github:garrytan/gbrain#stable", ms: 3500, phase: "download", detail: "gbrain 설치 완료" },
  { id: "brain", label: "brain 초기화·AI 설정", manual: "gbrain-dock setup --apply  (brain init, gbrain AI settings, MCP token)", ms: 2500, detail: "완료: brain 초기화, AI 설정, MCP 토큰" },
  {
    id: "ollama",
    label: "Ollama",
    manual: "Download ollama-windows-amd64.zip from the Ollama releases, extract it into %LOCALAPPDATA%\\Programs\\Ollama, then run gbrain-dock config --set ollama.manage=true --apply",
    ms: 3500,
    phase: "download",
    detail: "설치 완료; Ollama 시작함 (실행 중)",
    optional: true,
  },
  {
    id: "ollama-model",
    label: "임베딩 모델",
    manual: "ollama pull bge-m3 once Ollama runs; if registry access is blocked, copy the manifest and blobs into %USERPROFILE%\\.ollama\\models",
    ms: 5000,
    phase: "pulling bge-m3",
    detail: "bge-m3 받기 완료 (registry, 1200MB)",
    optional: true,
  },
  { id: "serve", label: "gbrain 서버 시작", manual: 'gbrain-dock serve --tray  (log: <stateDir>/logs/gbrain-server.log), or the tray menu "restart"', ms: 2000, detail: "gbrain 서버 실행 중 (포트 3131)" },
  { id: "harness", label: "AI 도구 연결", manual: "gbrain-dock harness status, then gbrain-dock harness apply --apply  (or the 연결 page of the web UI)", ms: 1500, detail: "프로필 2개 연결됨. 열려 있는 AI 도구는 다시 시작해야 적용됩니다" },
  { id: "autostart", label: "자동 시작", manual: "gbrain-dock autostart on --apply  (or the 설정 page of the web UI)", ms: 600, detail: "이전 선택 유지: 켜짐", skipped: true },
];

const MOCK_FAIL_DETAIL = "받지 못했습니다: registry.ollama.ai가 응답하지 않습니다 (mock 실패)";

/** What the mock flow needs from the rest of the mock store. */
export interface MockFlowHost {
  hasApiKey(): boolean;
  /** Step that fails when a run starts before it (null: every step succeeds). */
  failStep(): FlowStepId | null;
  isServerRunning(): boolean;
  /** Called once when a run ends without a failure. */
  onFlowDone(): void;
}

interface MockRun {
  fromIndex: number;
  startedAt: number;
  trigger: FlowView["trigger"];
  failIndex: number;
  kept: FlowStepView[];
}

function freshStep(spec: MockStepSpec): FlowStepView {
  const step: FlowStepView = { id: spec.id, label: spec.label, status: "pending", detail: "", progress: null, manual: spec.manual };
  return spec.optional ? { ...step, optional: true } : step;
}

function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** Steps of a run at `elapsed` ms after it started, and how it stands (running, failed or done). */
function stepsAt(run: MockRun, elapsed: number): { steps: FlowStepView[]; status: "running" | "failed" | "done" | "partial"; current: FlowStepId | null; endsAt: number } {
  const steps = MOCK_STEPS.map((spec, index) => (index < run.fromIndex ? structuredClone(run.kept[index]) : freshStep(spec)));
  let left = elapsed;
  let endsAt = 0;
  for (let index = run.fromIndex; index < MOCK_STEPS.length; index++) {
    const spec = MOCK_STEPS[index];
    const step = steps[index];
    if (left < spec.ms) {
      step.status = "running";
      step.progress = spec.phase ? { phase: spec.phase, pct: Math.floor((left / spec.ms) * 100) } : null;
      return { steps, status: "running", current: spec.id, endsAt: 0 };
    }
    left -= spec.ms;
    endsAt += spec.ms;
    if (index === run.failIndex) {
      Object.assign(step, { status: "failed", detail: MOCK_FAIL_DETAIL });
      if (!spec.optional) return { steps, status: "failed", current: null, endsAt };
      continue;
    }
    Object.assign(step, { status: spec.skipped ? "skipped" : "done", detail: spec.detail });
  }
  return { steps, status: steps.some((step) => step.status === "failed" && step.optional) ? "partial" : "done", current: null, endsAt };
}

/** Clock-driven stand-in for the engine's OnboardingFlow. */
export class MockFlow {
  private run: MockRun | null = null;
  private last: FlowView | null = null;

  constructor(private readonly host: MockFlowHost, private readonly now: () => number) {}

  get isRunning(): boolean {
    return this.view().status === "running";
  }

  view(): FlowView {
    if (this.run) return this.runView(this.run);
    if (this.last) return structuredClone(this.last);
    const steps = MOCK_STEPS.map(freshStep);
    return { status: this.host.hasApiKey() ? "idle" : "needs_api_key", steps, currentStep: null, failedStep: null, pct: 0, trigger: null, startedAt: null, finishedAt: null };
  }

  start(from?: FlowStepId, trigger: FlowView["trigger"] = "onboarding"): FlowView {
    if (this.isRunning) throw codedError("already_running", "설치가 이미 진행 중입니다. 진행 상황은 초기 설정 화면에서 볼 수 있습니다.");
    if (!this.host.hasApiKey()) return this.view();
    const fromIndex = from ? MOCK_STEPS.findIndex((spec) => spec.id === from) : 0;
    if (fromIndex < 0) throw codedError("bad_request", `알 수 없는 설치 단계: ${from}`);
    const failStep = this.host.failStep();
    const failIndex = failStep ? MOCK_STEPS.findIndex((spec) => spec.id === failStep) : -1;
    const previous = this.last?.steps ?? MOCK_STEPS.map(freshStep);
    const kept = previous.map((step, index) => (step.status === "failed" && !step.optional ? freshStep(MOCK_STEPS[index]) : step));
    this.run = { fromIndex, startedAt: this.now(), trigger, failIndex: failIndex > fromIndex ? failIndex : -1, kept };
    this.last = null;
    return this.view();
  }

  private runView(run: MockRun): FlowView {
    const { steps, status, current, endsAt } = stepsAt(run, this.now() - run.startedAt);
    const failed = status === "failed" ? steps.find((step) => step.status === "failed")?.id ?? null : null;
    const view: FlowView = {
      status,
      steps,
      currentStep: current,
      failedStep: failed,
      pct: flowPct(steps),
      trigger: run.trigger,
      startedAt: new Date(run.startedAt).toISOString(),
      finishedAt: status === "running" ? null : new Date(run.startedAt + endsAt).toISOString(),
    };
    if (status !== "running") {
      this.run = null;
      this.last = structuredClone(view);
      if (status === "done" || status === "partial") this.host.onFlowDone();
    }
    return view;
  }
}

/** Health items the way the engine's watch lists them: the API key, then every step that has a check. */
function healthItems(host: MockFlowHost): HealthItem[] {
  const hasKey = host.hasApiKey();
  const isServing = host.isServerRunning();
  const passed = (id: FlowStepId, detail: string): HealthItem => ({ id, label: MOCK_STEPS.find((spec) => spec.id === id)?.label ?? id, ok: true, detail });
  return [
    { id: "api-key", label: "API Key", ok: hasKey, detail: hasKey ? "저장됨" : "미설정 (초기 설정에서 입력 필요)" },
    passed("bun", "내장 bun 런타임 준비됨"),
    passed("gbrain-install", "gbrain 설치됨"),
    passed("brain", "brain 및 MCP 토큰 준비됨"),
    passed("ollama", "실행 중 (Ollama 기본 주소)"),
    passed("ollama-model", "bge-m3 준비됨 (Ollama에 등록됨)"),
    { id: "serve", label: "gbrain 서버 시작", ok: isServing, detail: isServing ? "gbrain 서버 실행 중 (포트 3131)" : "gbrain 서버 중지됨" },
    passed("harness", "연결됨 (사용자가 끈 1개는 그대로 둠)"),
    passed("autostart", "등록됨 (Windows 로그인 시 시작)"),
  ];
}

export function mockFlowMethods(host: MockFlowHost, now: () => number = Date.now): Pick<EngineAdapter, "getFlow" | "startFlow" | "getHealth" | "checkHealth" | "repairHealth"> {
  const health: HealthView = { checkedAt: null, items: [], ok: true, lastRepairAt: null, repairHeld: null };
  const check = (): HealthView => {
    const items = healthItems(host);
    Object.assign(health, { checkedAt: new Date(now()).toISOString(), items, ok: items.every((item) => item.ok) });
    return structuredClone(health);
  };
  check();
  // Like the engine's watch, a finished run is followed by a fresh check.
  const flow = new MockFlow({ ...host, onFlowDone: () => (host.onFlowDone(), void check()) }, now);
  return {
    async getFlow() {
      return flow.view();
    },
    async startFlow(from) {
      return flow.start(from);
    },
    async getHealth() {
      return structuredClone(health);
    },
    async checkHealth() {
      return check();
    },
    async repairHealth() {
      const view = flow.start(undefined, "repair");
      health.lastRepairAt = new Date(now()).toISOString();
      return view;
    },
  };
}
