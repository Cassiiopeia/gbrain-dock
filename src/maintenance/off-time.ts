// The times saving a tool's conversations was off, for the past-conversation import: it names them and can leave them out.

import { statSync } from "node:fs";
import type { BackfillTool } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { readCaptureOffPeriods, type OffPeriod } from "../core/capture-off-periods.ts";
import { readAutoSaveState } from "./auto-save-state.ts";
import { pageRenderer, sessionCore, type SessionInfo } from "./backfill-page.ts";
import { parseSession } from "./backfill-parse.ts";
import type { SessionRef } from "./backfill-sources/index.ts";

/** Tools saved by automatic saving, which has its own switch; omp and pi save themselves. */
const AUTO_SAVED_TOOLS = new Set<BackfillTool>(["claude-code", "codex"]);

/** The switch turned off, and for automatically saved tools the gaps after it was first on. */
export function offPeriodsOf(ctx: Pick<Ctx, "stateDir">, tool: BackfillTool): OffPeriod[] {
  const on = AUTO_SAVED_TOOLS.has(tool) ? readAutoSaveState(ctx).periods : [];
  const gaps = on.flatMap((period, index) => (period.to ? [{ from: period.to, to: on[index + 1]?.from ?? null }] : []));
  return [...readCaptureOffPeriods(ctx.stateDir), ...gaps];
}

export const isOffAt = (periods: readonly OffPeriod[], time: number) => periods.some((period) => time >= Date.parse(period.from) && (!period.to || time < Date.parse(period.to)));

/** The page an import writes; isOffTimeSkipped leaves out what was said while saving was off. */
export function importPage(ctx: Ctx, ref: SessionRef, session: SessionInfo, isOffTimeSkipped: boolean): { slug: string; content: string; dropped: number } | null {
  if (!isOffTimeSkipped) return pageRenderer(ctx.config)(ref.slugTool, session);
  const periods = offPeriodsOf(ctx, ref.tool);
  const entries = sessionCore(ctx.config).savableEntries(session.entries, (at) => !isOffAt(periods, Date.parse(at)));
  return pageRenderer(ctx.config)(ref.slugTool, { ...session, entries });
}

/** How many of these conversations hold turns from while saving was off. Only those that reach into an off time are read. */
export async function countOffTimeSessions(ctx: Ctx, refs: readonly SessionRef[]): Promise<number> {
  let count = 0;
  for (const ref of refs) {
    const periods = offPeriodsOf(ctx, ref.tool);
    if (!periods.length) continue;
    try {
      const lastWrite = statSync(ref.path).mtimeMs;
      if (!periods.some((period) => lastWrite >= Date.parse(period.from) && (!period.to || Date.parse(ref.startedAt) < Date.parse(period.to)))) continue;
      const { entries } = await parseSession(ref);
      if (entries.some((entry) => isOffAt(periods, Date.parse((entry as { timestamp?: string }).timestamp ?? "")))) count++;
    } catch {
      // A session that cannot be read is reported by the import itself
    }
  }
  return count;
}
