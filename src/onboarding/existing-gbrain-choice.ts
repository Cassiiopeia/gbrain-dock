// What the person decided about the gbrain already on this PC, kept in <stateDir>/existing-gbrain.json.
// Nothing is saved before an answer: no file means the question is still open.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";

/** Background work gbrain-dock can do in a brain; each one is off until the person turns it on. toolServer: gbrain-dock's own gbrain server for AI tools (it connects to the brain). */
export const EXISTING_GBRAIN_JOBS = ["scheduler", "summaries", "backfill", "watch", "toolFileSync", "toolServer"] as const;
export type ExistingGbrainJob = (typeof EXISTING_GBRAIN_JOBS)[number];

/** use-as-is: the brain stays the person's own; later: nothing runs and the question stays. Copy and separate are not saved here: they show as paths.gbrainHome. */
export const EXISTING_GBRAIN_CHOICES = ["use-as-is", "later"] as const;
export type ExistingGbrainChoice = (typeof EXISTING_GBRAIN_CHOICES)[number];

export interface ExistingGbrainState {
  schema: 1;
  choice: ExistingGbrainChoice;
  decidedAt: string;
  /** Jobs switched on by hand; only read for use-as-is. */
  enabledJobs: ExistingGbrainJob[];
}

export const existingGbrainStatePath = (ctx: Pick<Ctx, "stateDir">): string => join(ctx.stateDir, "existing-gbrain.json");

export const isExistingGbrainJob = (value: unknown): value is ExistingGbrainJob => (EXISTING_GBRAIN_JOBS as readonly unknown[]).includes(value);
export const isExistingGbrainChoice = (value: unknown): value is ExistingGbrainChoice => (EXISTING_GBRAIN_CHOICES as readonly unknown[]).includes(value);

export function readExistingGbrainState(ctx: Pick<Ctx, "stateDir">): ExistingGbrainState | null {
  const read = readJsonObject(existingGbrainStatePath(ctx));
  if (read.state !== "ok" || !isExistingGbrainChoice(read.value.choice)) return null;
  const jobs = Array.isArray(read.value.enabledJobs) ? read.value.enabledJobs.filter(isExistingGbrainJob) : [];
  return { schema: 1, choice: read.value.choice, decidedAt: typeof read.value.decidedAt === "string" ? read.value.decidedAt : "", enabledJobs: [...new Set(jobs)] };
}

/** Saves the answer; jobs that are not named are off. */
export function saveExistingGbrainChoice(ctx: Pick<Ctx, "stateDir" | "now">, choice: ExistingGbrainChoice, enabledJobs: readonly ExistingGbrainJob[] = []): ExistingGbrainState {
  const state: ExistingGbrainState = { schema: 1, choice, decidedAt: ctx.now().toISOString(), enabledJobs: choice === "use-as-is" ? [...new Set(enabledJobs)] : [] };
  writeJsonAtomic(existingGbrainStatePath(ctx), state);
  return state;
}
