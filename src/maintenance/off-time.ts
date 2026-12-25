// The times saving a tool's conversations was off: what was said then is never written by itself.

import type { BackfillTool } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { readCaptureOffPeriods, type OffPeriod } from "../core/capture-off-periods.ts";
import { readAutoSaveState } from "./auto-save-state.ts";

/** Tools saved by automatic saving, which has its own switch; omp and pi save themselves. */
const AUTO_SAVED_TOOLS = new Set<BackfillTool>(["claude-code", "codex"]);

/** The switch turned off, and for automatically saved tools the gaps after it was first on. */
export function offPeriodsOf(ctx: Pick<Ctx, "stateDir">, tool: BackfillTool): OffPeriod[] {
  const on = AUTO_SAVED_TOOLS.has(tool) ? readAutoSaveState(ctx).periods : [];
  const gaps = on.flatMap((period, index) => (period.to ? [{ from: period.to, to: on[index + 1]?.from ?? null }] : []));
  return [...readCaptureOffPeriods(ctx.stateDir), ...gaps];
}
