// Setup steps as data: each one declares detect / ask / apply / verify, its copy keys and a picture key, and belongs to
// one way of using the app (a mode). A new mode or step is one registration; screens and routes read the registry.

import { DockError } from "../core/contract.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import type { Exclusive } from "../commands/setup.ts";
import type { FetchLike } from "../serve/probes.ts";
import type { StepProgress, StepResult } from "./types.ts";

export interface SetupEnv {
  ctx: Ctx;
  fetch?: FetchLike;
  /** Runs work that needs the local store to itself; absent without a running engine. */
  exclusive?: Exclusive;
  gbrain?: GbrainRunner;
  report?: (progress: StepProgress) => void;
}

export interface SetupField {
  name: string;
  /** secret: never shown back or logged. text: one line. file: the content of a chosen or pasted file. */
  kind: "secret" | "text" | "file";
  copy: string;
  optional?: boolean;
}

export type SetupAnswers = Record<string, string>;

export interface SetupStep {
  id: string;
  /** Message keys (src/locales). */
  copy: { title: string; body: string };
  /** Which picture the screen shows. */
  asset: string;
  /** A failure or a skip leaves the mode usable. */
  optional?: boolean;
  ask: SetupField[];
  /** Read only; ok: nothing to do. */
  detect(env: SetupEnv): Promise<StepResult>;
  apply(env: SetupEnv, answers: SetupAnswers): Promise<StepResult>;
  /** Read only; did apply reach its goal. */
  verify(env: SetupEnv): Promise<StepResult>;
}

export interface SetupMode {
  id: string;
  copy: { title: string; body: string };
  asset: string;
  /** False: shown as a choice that cannot be taken yet. */
  available: boolean;
}

export interface SetupStepView {
  id: string;
  title: string;
  body: string;
  copy: SetupStep["copy"];
  asset: string;
  optional: boolean;
  ask: (SetupField & { label: string })[];
}

export interface SetupModeView extends SetupMode {
  title: string;
  body: string;
  steps: SetupStepView[];
}

export class SetupRegistry {
  private readonly modes = new Map<string, { mode: SetupMode; steps: SetupStep[] }>();

  addMode(mode: SetupMode, steps: SetupStep[] = []): void {
    if (this.modes.has(mode.id)) throw new Error(`setup mode registered twice: ${mode.id}`);
    this.modes.set(mode.id, { mode, steps: [] });
    for (const step of steps) this.addStep(mode.id, step);
  }

  addStep(modeId: string, step: SetupStep): void {
    const entry = this.entry(modeId);
    if (entry.steps.some((known) => known.id === step.id)) throw new Error(`setup step registered twice: ${modeId}/${step.id}`);
    entry.steps.push(step);
  }

  private entry(modeId: string) {
    const entry = this.modes.get(modeId);
    if (!entry) throw new DockError("not_found", `no setup mode ${modeId}`);
    return entry;
  }

  step(modeId: string, stepId: string): SetupStep {
    const step = this.entry(modeId).steps.find((known) => known.id === stepId);
    if (!step) throw new DockError("not_found", `no setup step ${modeId}/${stepId}`);
    return step;
  }

  /** Modes and their steps in registration order, with the text in the current language. */
  view(): SetupModeView[] {
    return [...this.modes.values()].map(({ mode, steps }) => ({
      ...mode,
      title: m(mode.copy.title),
      body: m(mode.copy.body),
      steps: steps.map((step) => ({
        id: step.id,
        title: m(step.copy.title),
        body: m(step.copy.body),
        copy: step.copy,
        asset: step.asset,
        optional: step.optional === true,
        ask: step.ask.map((field) => ({ ...field, label: m(field.copy) })),
      })),
    }));
  }
}

export interface StepRun {
  /** already: nothing to do. needs_input: `missing` lists the answers to give. plan: without apply nothing is written. */
  status: "already" | "needs_input" | "plan" | "done" | "failed";
  detail: string;
  missing?: string[];
}

/** One step, in order: detect, ask, apply, verify. Giving an answer runs a step again even when it has nothing to do. */
export async function runStep(registry: SetupRegistry, env: SetupEnv, modeId: string, stepId: string, answers: SetupAnswers = {}): Promise<StepRun> {
  const step = registry.step(modeId, stepId);
  // Every phase reads the settings as they are now: apply may have changed them.
  const fresh = (): SetupEnv => ({ ...env, ctx: withSavedConfig(env.ctx) });
  const given = step.ask.filter((field) => String(answers[field.name] ?? "").trim());
  const before = await step.detect(fresh());
  if (before.ok && !given.length) return { status: "already", detail: before.detail };
  const missing = step.ask.filter((field) => !field.optional && !given.includes(field)).map((field) => field.name);
  if (missing.length) return { status: "needs_input", detail: before.detail, missing };
  if (!env.ctx.apply) return { status: "plan", detail: before.detail };
  const applied = await step.apply(fresh(), answers);
  if (!applied.ok) return { status: "failed", detail: applied.detail };
  const after = await step.verify(fresh());
  return { status: after.ok ? "done" : "failed", detail: after.ok ? applied.detail : after.detail };
}
