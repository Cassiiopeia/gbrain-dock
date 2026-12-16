// Mock install flow and health watch: the ten engine steps advance with the clock, so the onboarding page and the
// dashboard's repair progress can be developed without installing anything. A stored key containing "fail" makes
// the embedding model step fail whenever a run starts before it (a retry from that step succeeds). The model step is
// optional like in the engine, so the run goes on and ends partial (semantic search off), the screen to develop.

import { flowPct } from "../../onboarding/flow.ts";
import type { EngineAdapter, FlowStepId, FlowStepView, FlowView, HealthItem, HealthView } from "../types.ts";
import { m, language } from "../../core/i18n.ts";

interface MockStepSpec {
  id: FlowStepId;
  label: string;
  manual: string;
  /** How long the step runs in the mock. */
  ms: number;
  detail: string;
  /** Download phase shown with a percentage while the step runs. */
  phase?: string;
  /** Output lines shown one after another under the sentence (a step without a known size has no percentage). */
  lines?: string[];
  /** Size in bytes of a download with a known total. */
  totalBytes?: number;
  /** Found already in place: the step ends as skipped. */
  skipped?: boolean;
  /** A failure does not stop the run (Ollama, the embedding model). */
  optional?: boolean;
}

/** Built on each use, so the labels follow the current language. */
const mockSteps = (): MockStepSpec[] => [
  { id: "check", label: m("store-flow.01"), manual: "gbrain-dock doctor", ms: 1200, detail: m("store-flow.02") },
  { id: "ports", label: m("store-flow.03"), manual: "gbrain-dock config --set port=<free port> --apply  (web UI: uiPort)", ms: 600, detail: m("store-flow.04") },
  { id: "bun", label: m("store-flow.05"), manual: "install bun (https://bun.sh), or set gbrain-dock config --set paths.bun=<bun.exe> --apply", ms: 600, detail: m("store-flow.06"), skipped: true },
  { id: "gbrain-install", label: m("store-flow.07"), manual: "bun install -g github:garrytan/gbrain#stable", ms: 3500, phase: "download", lines: ["bun install -g github:garrytan/gbrain#stable", "Resolving dependencies", "Resolved, downloaded and extracted [412]", "Saved lockfile", "installed gbrain with binaries"], detail: m("store-flow.08") },
  { id: "brain", label: m("store-flow.09"), manual: "gbrain-dock setup --apply  (brain init, gbrain AI settings, MCP token)", ms: 2500, detail: m("store-flow.10") },
  {
    id: "ollama",
    label: "Ollama",
    manual: "Download ollama-windows-amd64.zip from the Ollama releases, extract it into %LOCALAPPDATA%\\Programs\\Ollama, then run gbrain-dock config --set ollama.manage=true --apply",
    ms: 3500,
    phase: "download",
    totalBytes: 150 * 1024 * 1024,
    detail: m("store-flow.11"),
    optional: true,
  },
  {
    id: "ollama-model",
    label: m("store-flow.12"),
    manual: "ollama pull embeddinggemma once Ollama runs; if registry access is blocked, copy the manifest and blobs into %USERPROFILE%\\.ollama\\models",
    ms: 5000,
    phase: "pulling embeddinggemma",
    totalBytes: 620 * 1024 * 1024,
    detail: m("store-flow.13"),
    optional: true,
  },
  { id: "serve", label: m("store-flow.14"), manual: 'gbrain-dock serve --tray  (log: <stateDir>/logs/gbrain-server.log), or the tray menu "restart"', ms: 2000, detail: m("store-flow.15") },
  { id: "harness", label: m("store-flow.16"), manual: m("store-flow.17"), ms: 1500, detail: m("store-flow.18") },
  { id: "autostart", label: m("store-flow.19"), manual: m("store-flow.20"), ms: 600, detail: m("store-flow.21"), skipped: true },
];

const mockFailDetail = () => m("store-flow.22");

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
  const steps = mockSteps().map((spec, index) => (index < run.fromIndex ? structuredClone(run.kept[index]) : freshStep(spec)));
  let left = elapsed;
  let endsAt = 0;
  for (let index = run.fromIndex; index < mockSteps().length; index++) {
    const spec = mockSteps()[index];
    const step = steps[index];
    if (left < spec.ms) {
      step.status = "running";
      const ratio = left / spec.ms;
      const line = spec.lines ? spec.lines[Math.min(Math.floor(ratio * spec.lines.length), spec.lines.length - 1)] : spec.phase ? `~/.gbrain-dock/downloads/${spec.id}.part` : undefined;
      step.progress = spec.phase || spec.lines ? { phase: spec.phase ?? "install", pct: spec.phase ? Math.floor(ratio * 100) : null, ...(spec.totalBytes ? { bytes: Math.floor(ratio * spec.totalBytes), total: spec.totalBytes } : {}), ...(line ? { line } : {}) } : null;
      return { steps, status: "running", current: spec.id, endsAt: 0 };
    }
    left -= spec.ms;
    endsAt += spec.ms;
    if (index === run.failIndex) {
      Object.assign(step, { status: "failed", detail: mockFailDetail() });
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
    const steps = mockSteps().map(freshStep);
    return { status: "idle", steps, currentStep: null, failedStep: null, pct: 0, trigger: null, startedAt: null, finishedAt: null };
  }

  start(from?: FlowStepId, trigger: FlowView["trigger"] = "onboarding"): FlowView {
    if (this.isRunning) throw codedError("already_running", m("store-flow.23"));
    const fromIndex = from ? mockSteps().findIndex((spec) => spec.id === from) : 0;
    if (fromIndex < 0) throw codedError("bad_request", `${m("store-flow.24")}${from}`);
    const failStep = this.host.failStep();
    const failIndex = failStep ? mockSteps().findIndex((spec) => spec.id === failStep) : -1;
    const previous = this.last?.steps ?? mockSteps().map(freshStep);
    const kept = previous.map((step, index) => (step.status === "failed" && !step.optional ? freshStep(mockSteps()[index]) : step));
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

/** Health items the way the engine's watch lists them: the API key row (never a failure), then every step that has a check. */
function healthItems(host: MockFlowHost): HealthItem[] {
  const hasKey = host.hasApiKey();
  const isServing = host.isServerRunning();
  const passed = (id: FlowStepId, detail: string): HealthItem => ({ id, label: mockSteps().find((spec) => spec.id === id)?.label ?? id, ok: true, detail });
  return [
    { id: "api-key", label: m("watch.apiKey"), ok: true, detail: hasKey ? m("store-flow.25") : m("store-flow.26") },
    passed("bun", m("store-flow.27")),
    passed("gbrain-install", m("store-flow.28")),
    passed("brain", m("store-flow.29")),
    passed("ollama", m("store-flow.30")),
    passed("ollama-model", m("store-flow.31")),
    { id: "serve", label: m("store-flow.14"), ok: isServing, detail: isServing ? m("store-flow.15") : m("store-flow.32") },
    passed("harness", m("store-flow.33")),
    passed("autostart", m("store-flow.34")),
  ];
}

export function mockFlowMethods(host: MockFlowHost, now: () => number = Date.now): Pick<EngineAdapter, "getFlow" | "startFlow" | "getHealth" | "checkHealth" | "repairHealth"> {
  const health: HealthView = { checkedAt: null, items: [], ok: true, lastRepairAt: null, repairHeld: null };
  let checkedLanguage = language();
  const check = (): HealthView => {
    checkedLanguage = language();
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
      // Like the engine's watch: texts follow a language change.
      if (checkedLanguage !== language()) return check();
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
