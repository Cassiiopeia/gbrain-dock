// Top of the log screen: how the last automatic run ended, split into document indexing and session summaries.
// The engine remembers only the last run, so this shows that one result (same /maintenance data), not a list.

import { esc, fmtTime } from "../core.js";
import { skelCard, slot } from "../loader.js";
import { t } from "../i18n.js";
import { adviceLine, stageDetailText } from "./run-advice.js";
import { fmtDuration, STATE_TEXT, TRIGGER_TEXT } from "./summarize-progress.js";
import { detailsHtml, rowHtml, sectionHtml } from "./set-rows.js";

const GROUPS = [
  { name: t("runHistory.groupIndex"), concept: "index", stages: ["import", "embed"] },
  { name: t("runHistory.groupSummary"), concept: "summary", stages: ["summarize", "retention"] },
];

const PILL = { running: "pill-info", failed: "pill-warn", done: "pill-ok", skipped: "pill-muted", pending: "pill-muted" };

/** One state for a group of stages: a running or failed stage decides, else done when any finished, else skipped. */
function groupState(stages) {
  for (const state of ["running", "failed"]) if (stages.some((stage) => stage.state === state)) return state;
  if (stages.some((stage) => stage.state === "done")) return "done";
  return stages.some((stage) => stage.state === "pending") ? "pending" : "skipped";
}

const shortLabel = (label) => label.split(" · ").pop();

export function runHistorySlotHtml() {
  return slot("run-history", skelCard(3));
}

/** The newest failed job with its cause line; nothing when no job failed since the app started. */
function failedJobRow(job) {
  if (!job) return "";
  return rowHtml({ label: t("runHistory.failedJobLabel"), help: `${job.label} · ${fmtTime(job.finishedAt)} · ${job.cause}`, chip: { text: STATE_TEXT.failed, cls: PILL.failed } });
}

/** The card for a GET /maintenance/progress answer. */
export function runHistoryHtml(progress) {
  const run = progress?.run;
  if (!run) {
    return sectionHtml({ title: t("runHistory.title") }, [rowHtml({ label: t("runHistory.emptyLabel"), help: t("runHistory.emptyHelp") }), failedJobRow(progress?.failedJob)].filter(Boolean));
  }
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Date.now();
  const when = `${TRIGGER_TEXT[run.trigger] ?? run.trigger} · ${fmtTime(run.startedAt)} · ${progress.isRunning ? t("runHistory.elapsed") : t("runHistory.duration")} ${fmtDuration(end - Date.parse(run.startedAt))}`;
  const head = rowHtml({ label: progress.isRunning ? t("runHistory.runningNow") : run.cancelled ? t("runHistory.lastStopped") : t("runHistory.lastRun"), help: when });
  const groups = GROUPS.map((group) => {
    const stages = progress.stages.filter((stage) => group.stages.includes(stage.id));
    if (!stages.length) return "";
    const state = groupState(stages);
    const detail = stages.map((stage) => `${shortLabel(stage.label)} ${STATE_TEXT[stage.state]}${stageDetailText(stage) ? `(${stageDetailText(stage)})` : ""}`).join(" · ");
    return rowHtml({ label: group.name, help: detail, chip: { text: STATE_TEXT[state], cls: PILL[state] } });
  });
  const issues = run.issues.length ? rowHtml({ label: t("runHistory.issuesLabel"), extra: detailsHtml(t("runHistory.details"), `<div class="muted">${esc(adviceLine(run.issues))}</div>`) }) : "";
  return sectionHtml({ title: t("runHistory.title") }, [head, ...groups, issues, failedJobRow(progress.failedJob)].filter(Boolean));
}

/** Fills the slot; a card that cannot be read leaves the log screen as it was. */
export async function mountRunHistory(slot, ctx) {
  if (!slot) return;
  await ctx.card(slot, {
    key: "logs:run-history",
    label: t("runHistory.title"),
    load: (signal) => ctx.fetch("/api/maintenance/progress", { signal }),
    render: (progress, element) => {
      element.innerHTML = runHistoryHtml(progress);
    },
  });
}
