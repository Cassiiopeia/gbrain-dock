// The progress view of a maintenance run: its stages (import, embed, session summary, retention) in order with a state
// each, derived from the run record the runner keeps up to date.

import type { MaintenanceScope } from "../core/contract.ts";
import { EMBED_BLOCKED_PREFIX } from "./ingest.ts";
import { touchesScope } from "./last-runs.ts";
import { labels, m } from "../core/i18n.ts";
import { inCurrentLanguage, WORKLOG_FAILURE_PREFIX } from "./worklog.ts";
import type { MaintenanceRun, MaintenanceStatus } from "../core/contract.ts";
import { actionFor, explainFailure, type FailureKind } from "../core/failure-reason.ts";
import type { MaintenanceProgress, MaintenanceStage, StageState, SummarizeProgress } from "../core/maintenance-progress.ts";

// The stage names carry the concept they belong to: documents (import, embed) or sessions (summarize, retention).
const LABELS = labels({ import: "progress.import", embed: "progress.embed", summarize: "progress.summarize", retention: "progress.retention" });

function stepState(result: string): StageState {
  if (result === "running") return "running";
  if (result === "skipped" || result === "cancelled") return "skipped";
  return result === "ok" ? "done" : "failed";
}

/** A stage the run was asked for but has not reached is pending while the run goes on, skipped once it ended. */
function unreached(run: MaintenanceRun): StageState {
  return run.finishedAt ? "skipped" : "pending";
}

/** A step result ("timeout", "exit 1") as a sentence; the raw value stays in the log. */
function failedReason(result: string | undefined): string | null {
  if (!result) return null;
  return result === "timeout" ? m("progress.failedTimeout") : m("progress.failedError");
}

function cliStage(run: MaintenanceRun, id: "import" | "embed"): MaintenanceStage {
  const steps = run.steps.filter((step) => step.name === id);
  if (!run.planned?.includes(id) && !steps.length) return { id, label: LABELS[id], state: "skipped", detail: m("progress.notInRun") };
  if (!steps.length) return { id, label: LABELS[id], state: unreached(run), detail: null };
  const states = steps.map((step) => stepState(step.result));
  const state: StageState = states.includes("running") ? "running" : states.includes("failed") ? "failed" : states.every((s) => s === "skipped") ? "skipped" : "done";
  const done = steps.filter((step) => step.result !== "running").length;
  const detail = id === "import" && steps.length > 1 ? m("progress.folders", { done, total: steps.length }) : (failedReason(steps.find((step) => stepState(step.result) === "failed")?.result) ?? steps[steps.length - 1].detail);
  const blocked = id === "embed" && state === "failed" ? run.issues.find((issue) => issue.startsWith(EMBED_BLOCKED_PREFIX)) : undefined;
  if (blocked) return { id, label: LABELS[id], state, detail: blocked.slice(EMBED_BLOCKED_PREFIX.length), isBlocked: true };
  return { id, label: LABELS[id], state, detail };
}

function retentionStage(run: MaintenanceRun, own: StageState, progress: SummarizeProgress | undefined, retentionDays: number): MaintenanceStage {
  const base = { id: "retention" as const, label: LABELS.retention };
  if (own === "skipped" || (own === "failed" && !progress)) return { ...base, state: "skipped", detail: null };
  if (retentionDays <= 0) return { ...base, state: "skipped", detail: m("progress.noRetention") };
  if (progress?.phase === "retention") return { ...base, state: "running", detail: null };
  if (progress?.phase === "done") return { ...base, state: "done", detail: m("progress.pruned", { count: progress.pruned }) };
  return { ...base, state: unreached(run), detail: null };
}

function summaryStages(run: MaintenanceRun, retentionDays: number, isSummaryEnabled: boolean): MaintenanceStage[] {
  const planned = run.planned?.includes("summarize") || run.steps.some((step) => step.name === "summarize");
  const off = (id: "summarize" | "retention", detail: string): MaintenanceStage => ({ id, label: LABELS[id], state: "skipped", detail });
  if (!planned) return [off("summarize", m("progress.notInRun")), off("retention", m("progress.notInRun"))];
  const step = run.steps.find((candidate) => candidate.name === "summarize");
  const progress = run.summarize;
  if (!step && !progress) return isSummaryEnabled ? [{ id: "summarize", label: LABELS.summarize, state: unreached(run), detail: null }, { id: "retention", label: LABELS.retention, state: unreached(run), detail: null }] : [off("summarize", m("progress.summaryOff")), off("retention", m("progress.summaryOff"))];
  const own = stepState(step?.result ?? "running");
  const summarize: MaintenanceStage = {
    id: "summarize",
    label: LABELS.summarize,
    state: progress && (progress.phase === "reading" || progress.phase === "summarizing") ? "running" : own === "running" && progress?.phase === "retention" ? "done" : own,
    detail: progress ? m(progress.failed ? "progress.sessionsFailed" : "progress.sessions", { done: progress.done, total: progress.total, failed: progress.failed }) : (step?.detail ?? null),
  };
  return [summarize, retentionStage(run, own, progress, retentionDays)];
}

/** The run with a readable reason on each failed session and on an early stop (raw text stays in the details). */
function explained(run: MaintenanceRun): MaintenanceRun {
  const stop = run.summarize?.stoppedBy;
  const worded = { ...run, issues: run.issues.map(inCurrentLanguage), summaryIssues: run.summaryIssues?.map(inCurrentLanguage) };
  if (!run.summarize || (!run.summarize.failures.length && !stop)) return worded;
  const failures = run.summarize.failures.map((failure) => {
    const { text, hint } = explainFailure(failure.reason);
    return { ...failure, text, hint };
  });
  // The run's issue lines name the same failures with their raw text (the dashboard card shows the first one).
  const readable = new Map(failures.map((failure) => [`${WORKLOG_FAILURE_PREFIX()}${failure.title}: ${failure.reason}`, `${WORKLOG_FAILURE_PREFIX()}${failure.title}: ${failure.text}`]));
  // The stop was recorded with the raw error and the advice in the run's language: both are worded now
  const stoppedBy = stop ? { ...stop, message: explainFailure(stop.message).text, action: actionFor(stop.kind as FailureKind) } : null;
  const explain = (issue: string) => readable.get(issue) ?? (stop && stoppedBy && issue.endsWith(stop.action) ? m("worklog.stopped", { action: stoppedBy.action }) : issue);
  return { ...worded, issues: worded.issues.map(explain), summaryIssues: worded.summaryIssues?.map(explain), summarize: { ...run.summarize, failures, stoppedBy } };
}

function runView(run: MaintenanceRun, status: MaintenanceStatus, isRunning: boolean): MaintenanceProgress {
  const stages = [cliStage(run, "import"), cliStage(run, "embed"), ...summaryStages(run, status.summarize.retentionDays, status.summarize.enabled)];
  return { isRunning, run: explained(run), stages };
}

export function buildProgress(status: MaintenanceStatus): MaintenanceProgress {
  const run = status.running ?? status.last;
  if (!run) return { isRunning: false, run: null, stages: [] };
  const view = runView(run, status, status.running !== null);
  const kept = Object.entries(status.kept ?? {}).flatMap(([scope, own]) => (own && !touchesScope(run, scope as MaintenanceScope) ? [[scope, runView(own, status, false)]] : []));
  return kept.length ? { ...view, kept: Object.fromEntries(kept) } : view;
}
