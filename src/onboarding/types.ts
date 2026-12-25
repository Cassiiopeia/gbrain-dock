// Shape of one onboarding step: a fast, side-effect-free check, a retry-safe install with progress, and the
// guidance shown when the automatic install fails.

import type { Ctx } from "../core/context.ts";

export interface StepProgress {
  phase: string;
  pct: number | null;
  bytes?: number;
  total?: number | null;
  /** The newest real output line or the path being written; shown small under the step sentence. */
  line?: string;
}

export interface StepResult {
  ok: boolean;
  detail: string;
  /** Off because the person turned the database off. */
  isOffByUser?: boolean;
  /** The brain's config.json cannot be read: the row leads to the backups. */
  isConfigDamaged?: boolean;
}

export interface StepInstallOptions {
  onProgress?(progress: StepProgress): void;
  /** One line of the install log (what was tried and why it failed); steps hand it on to the installers. */
  log?(line: string): void;
}

export interface OnboardingStep {
  id: string;
  label: string;
  check(ctx: Ctx): Promise<StepResult>;
  install(ctx: Ctx, opts?: StepInstallOptions): Promise<StepResult>;
  /** What to do by hand; a function where the folders and downloads differ per platform. */
  manual: string | ((ctx: Ctx) => string);
}

/** Steps of the automatic install flow, in the order they run. */
export type FlowStepId = "check" | "ports" | "bun" | "gbrain-install" | "brain" | "ollama" | "ollama-model" | "database" | "serve" | "harness" | "autostart";

export type FlowStepStatus = "pending" | "running" | "done" | "skipped" | "failed";

export interface FlowStepView {
  id: FlowStepId;
  label: string;
  status: FlowStepStatus;
  detail: string;
  progress: StepProgress | null;
  /** What the user can do by hand when the automatic step fails. */
  manual: string;
  /** A failure of this step does not stop the flow (Ollama and the embedding model: search falls back to keywords). */
  optional?: boolean;
}

/**
 * partial: every required step finished but an optional one failed (semantic search is off, keyword search works).
 */
export type FlowStatus = "idle" | "running" | "done" | "partial" | "failed";

export interface FlowView {
  status: FlowStatus;
  steps: FlowStepView[];
  currentStep: FlowStepId | null;
  failedStep: FlowStepId | null;
  /** Whole-flow progress, 0-100. */
  pct: number;
  trigger: "onboarding" | "repair" | "cli" | null;
  startedAt: string | null;
  finishedAt: string | null;
}

/** One flow step bound to the running engine; `run` reports skipped when the step found nothing to do. */
export interface FlowTask {
  id: FlowStepId;
  label: string;
  manual: string;
  /** A failure is recorded but the flow goes on (see FlowStepView.optional). */
  optional?: boolean;
  /** Downloads or rewrites the brain: runs only when the person starts it, never from automatic repair. */
  isManualRepairOnly?: boolean;
  run(report: (progress: StepProgress) => void): Promise<StepResult & { skipped?: boolean }>;
  /** True while the step has nothing to do with this PC: it is neither listed nor watched. */
  isAbsent?(): boolean;
  /** Something happened that the last check has not seen: the watch looks again without waiting for its tick. */
  isOutdated?(): boolean;
  /** Side-effect-free check for the health watch; tasks without one are not watched. */
  check?(): Promise<StepResult>;
}

export interface HealthItem {
  id: FlowStepId | "api-key";
  label: string;
  ok: boolean;
  detail: string;
  /** Off because the person turned the database off. */
  isOffByUser?: boolean;
  /** The brain's config.json cannot be read: the row leads to the backups. */
  isConfigDamaged?: boolean;
}

export interface HealthView {
  checkedAt: string | null;
  items: HealthItem[];
  /** Every watched item is fine. */
  ok: boolean;
  /** Automatic repair: the last time it started a flow, and why it is held back (if it is). */
  lastRepairAt: string | null;
  repairHeld: string | null;
}
