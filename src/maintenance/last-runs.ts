// The last maintenance run on disk: the latest one, and the latest one of each screen's work, so an import does not
// take the summary result off the sessions screen (and the other way round).

import { join } from "node:path";
import type { MaintenanceRun, MaintenanceScope, MaintenanceStepName } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";

export const SCOPE_STEPS: Record<MaintenanceScope, MaintenanceStepName[]> = { index: ["import", "embed"], summary: ["summarize"] };

/** True when the run planned or did any step of that screen's work. */
export function touchesScope(run: MaintenanceRun, scope: MaintenanceScope): boolean {
  const names = [...(run.planned ?? []), ...run.steps.map((step) => step.name)];
  return names.some((name) => SCOPE_STEPS[scope].includes(name as MaintenanceStepName));
}

const runPath = (ctx: Ctx, scope?: MaintenanceScope) => join(ctx.stateDir, scope ? `maintenance-last-${scope}.json` : "maintenance-last.json");

/** The last run (of one screen's work when `scope` is given), kept so the progress view still has it after a restart. */
export function readLastRun(ctx: Ctx, scope?: MaintenanceScope): MaintenanceRun | null {
  const read = readJsonObject(runPath(ctx, scope));
  return read.state === "ok" && typeof read.value.startedAt === "string" && Array.isArray(read.value.steps) ? (read.value as unknown as MaintenanceRun) : null;
}

/** When the last maintenance run started (any trigger); null before the first run. The scheduler uses it to catch up a missed slot. */
export function lastRunStartedAt(ctx: Ctx): Date | null {
  const run = readLastRun(ctx);
  const started = run ? new Date(run.startedAt) : null;
  return started && !Number.isNaN(started.getTime()) ? started : null;
}

function write(path: string, run: MaintenanceRun): void {
  try {
    writeJsonAtomic(path, run);
  } catch {
    // The record only feeds the progress view; a locked state folder must not fail the run.
  }
}

export function writeLastRun(ctx: Ctx, run: MaintenanceRun): void {
  write(runPath(ctx), run);
  for (const scope of Object.keys(SCOPE_STEPS) as MaintenanceScope[]) if (touchesScope(run, scope)) write(runPath(ctx, scope), run);
}
