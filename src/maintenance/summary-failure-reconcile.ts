// Removes the resolved failures from a finished summary run: the session's text stamp is in worklog-state.json, or the session does not exist.
// Records without a session id are matched by title once and carry the id from then on.

import type { Ctx } from "../core/context.ts";
import { m } from "../core/i18n.ts";
import type { MaintenanceRun } from "../core/contract.ts";
import type { SummaryFailure } from "../core/maintenance-progress.ts";
import { summaryStamp } from "./summarizer.ts";
import { RETENTION_REASON_PREFIX, WORKLOG_FAILURE_PREFIX, contentRoot, inCurrentLanguage, localDate, readSessions, readWorklogState, type SessionDoc } from "./worklog.ts";

const FIXED_RESULTS = new Set(["ok", "skipped", "running", "failed", "cancelled", "timeout"]);

/** The step result "failed: N": every result that is not one of the fixed words. */
const isFailureCount = (result: string) => !FIXED_RESULTS.has(result);

/** A failure of removing an old raw page is not a failed summary and has no session to retry. */
const isRetention = (failure: SummaryFailure) => failure.reason.startsWith(RETENTION_REASON_PREFIX);

/** Session ids of the failures that are still failing in the run (what a retry takes). */
export function failedSessionIds(run: MaintenanceRun | null): Set<string> {
  const ids = new Set<string>();
  for (const failure of run?.summarize?.failures ?? []) if (failure.sessionId) ids.add(failure.sessionId);
  return ids;
}

/** Updates the run in place; true when it changed and should be saved again. */
export function reconcileSummaryFailures(ctx: Ctx, run: MaintenanceRun): boolean {
  const summary = run.summarize;
  if (!summary || !run.finishedAt || !summary.failures.some((failure) => !isRetention(failure))) return false;
  const needsSessions = summary.failures.some((failure) => !isRetention(failure) && !(failure.sessionId && failure.stamp));
  let state: Map<string, string>;
  let sessions: SessionDoc[] = [];
  try {
    state = readWorklogState(ctx);
    if (needsSessions) sessions = readSessions(contentRoot(ctx), localDate(ctx.now()));
  } catch {
    // A state file or session folder that cannot be read says nothing about the sessions; the failures stay as they are.
    return false;
  }
  const kept: SummaryFailure[] = [];
  const dropped: SummaryFailure[] = [];
  let recovered = 0;
  let isAnnotated = false;
  for (const failure of summary.failures) {
    if (isRetention(failure)) {
      kept.push(failure);
    } else if (failure.sessionId && failure.stamp) {
      if (state.get(failure.sessionId) === failure.stamp) {
        recovered++;
        dropped.push(failure);
      } else kept.push(failure);
    } else {
      const same = sessions.filter((session) => session.title === failure.title);
      const open = same.find((session) => state.get(session.id) !== summaryStamp(session.transcript));
      if (open) {
        kept.push({ ...failure, sessionId: open.id, stamp: summaryStamp(open.transcript) });
        isAnnotated = true;
      } else {
        if (same.length) recovered++;
        dropped.push(failure);
      }
    }
  }
  if (!dropped.length && !isAnnotated) return false;
  summary.failures = kept;
  summary.failed = Math.max(0, summary.failed - dropped.length);
  summary.summarized += recovered;
  summary.unchanged += dropped.length - recovered;
  const droppedIssues = new Set(dropped.map((failure) => `${WORKLOG_FAILURE_PREFIX()}${failure.title}: ${failure.reason}`));
  run.issues = run.issues.filter((issue) => !droppedIssues.has(inCurrentLanguage(issue)));
  const step = run.steps.find((candidate) => candidate.name === "summarize");
  if (step && isFailureCount(step.result)) step.result = kept.length ? m("runner.02", { length: kept.length }) : summary.stoppedBy ? step.result : "ok";
  return true;
}
