// Automatic install flow: check -> ports -> bun -> gbrain -> brain -> Ollama -> model -> serve -> harnesses -> autostart.
// Steps run one after another; each one first checks and only installs what is missing, so a run is safe to repeat.
// A failed step stops the flow with its manual text; start({ from }) retries from that step. An optional step (Ollama,
// the embedding model) that fails does not stop it: the run ends as partial, search works without embeddings.
// The API key is the only input: without a stored key the flow waits in needs_api_key.

import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import type { FlowStepId, FlowStepView, FlowTask, FlowView, StepProgress } from "./types.ts";

export interface FlowOptions {
  tasks: FlowTask[];
  hasApiKey: () => boolean;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface FlowStart {
  /** Run from this step on; earlier steps keep their result. Default: the whole flow. */
  from?: FlowStepId;
  trigger?: FlowView["trigger"];
  /** Run the install steps although no language model is set up (search and the install need none; only summaries do). */
  withoutLlm?: boolean;
}

function freshStep(task: FlowTask): FlowStepView {
  const step: FlowStepView = { id: task.id, label: task.label, status: "pending", detail: "", progress: null, manual: task.manual };
  return task.optional ? { ...step, optional: true } : step;
}

/** Whole-flow percentage: finished steps (an optional one that failed included) count fully, the running one by its own progress. */
export function flowPct(steps: FlowStepView[]): number {
  if (!steps.length) return 0;
  let sum = 0;
  for (const step of steps) {
    if (step.status === "done" || step.status === "skipped" || (step.status === "failed" && step.optional)) sum += 1;
    else if (step.status === "running" && step.progress?.pct != null) sum += Math.min(Math.max(step.progress.pct, 0), 100) / 100;
  }
  return Math.round((sum / steps.length) * 100);
}

export class OnboardingFlow {
  private state: FlowView;
  private running: Promise<FlowView> | null = null;
  private readonly finishedListeners: ((view: FlowView) => void)[] = [];
  private readonly now: () => Date;
  private readonly log: (line: string) => void;

  constructor(private readonly opts: FlowOptions) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => {});
    this.state = { status: "idle", steps: opts.tasks.map(freshStep), currentStep: null, failedStep: null, pct: 0, trigger: null, startedAt: null, finishedAt: null };
  }

  get isRunning(): boolean {
    return this.running !== null;
  }

  view(): FlowView {
    if (!this.running && (this.state.status === "idle" || this.state.status === "needs_api_key")) {
      this.state.status = this.opts.hasApiKey() ? "idle" : "needs_api_key";
    }
    return structuredClone({ ...this.state, pct: flowPct(this.state.steps) });
  }

  /** Starts a run in the background; `done` settles with the final view. Refuses while a run is going. */
  start(opts: FlowStart = {}): { view: FlowView; done: Promise<FlowView> } {
    if (this.running) throw new DockError("already_running", "the install flow is already running", "wait for it to finish (GET /onboarding/flow)");
    if (!opts.withoutLlm && !this.opts.hasApiKey()) {
      this.state.status = "needs_api_key";
      return { view: this.view(), done: Promise.resolve(this.view()) };
    }
    const fromIndex = opts.from ? this.opts.tasks.findIndex((task) => task.id === opts.from) : 0;
    if (fromIndex < 0) throw new DockError("bad_request", `unknown flow step: ${opts.from}`);
    // Earlier steps keep their result; only a failed required step (which ended the last run) starts over.
    const isKept = (index: number) => index < fromIndex && !!this.state.steps[index] && (this.state.steps[index].status !== "failed" || this.state.steps[index].optional === true);
    this.state.steps = this.opts.tasks.map((task, index) => (isKept(index) ? this.state.steps[index] : freshStep(task)));
    Object.assign(this.state, { status: "running", currentStep: null, failedStep: null, trigger: opts.trigger ?? "onboarding", startedAt: this.now().toISOString(), finishedAt: null });
    const run = this.runFrom(fromIndex).finally(() => (this.running = null));
    void run.then((view) => {
      for (const listener of this.finishedListeners) listener(view);
    });
    this.running = run;
    return { view: this.view(), done: run };
  }

  /** Called after every run ends (done or failed), e.g. so the health watch checks again. */
  onFinished(listener: (view: FlowView) => void): void {
    this.finishedListeners.push(listener);
  }

  /** Settles when the current run (if any) ends. */
  async idle(): Promise<void> {
    if (this.running) await this.running;
  }

  private async runFrom(fromIndex: number): Promise<FlowView> {
    this.log(`install flow started (${this.state.trigger}${fromIndex ? `, from ${this.opts.tasks[fromIndex].id}` : ""})`);
    for (let index = fromIndex; index < this.opts.tasks.length; index++) {
      const task = this.opts.tasks[index];
      const step = this.state.steps[index];
      this.state.currentStep = task.id;
      step.status = "running";
      step.detail = "";
      step.progress = null;
      const report = (progress: StepProgress) => (step.progress = { ...progress });
      try {
        const result = await task.run(report);
        step.detail = result.detail;
        step.status = !result.ok ? "failed" : result.skipped ? "skipped" : "done";
      } catch (e) {
        // A step that throws fails like one that reports failure; the user gets its manual text and a retry.
        step.status = "failed";
        step.detail = errorMessage(e);
      }
      step.progress = null;
      this.log(`install flow: ${task.id} ${step.status}${step.detail ? `: ${step.detail}` : ""}`);
      if (step.status === "failed" && !task.optional) {
        Object.assign(this.state, { status: "failed", failedStep: task.id, currentStep: null, finishedAt: this.now().toISOString() });
        return this.view();
      }
    }
    const isPartial = this.state.steps.some((step) => step.status === "failed" && step.optional);
    Object.assign(this.state, { status: isPartial ? "partial" : "done", currentStep: null, finishedAt: this.now().toISOString() });
    this.log(isPartial ? "install flow finished; semantic search is off until Ollama and the embedding model work" : "install flow finished");
    return this.view();
  }
}
