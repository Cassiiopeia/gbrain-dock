// Dashboard concept rows: document index, session storage, session summary. Each row shows its own state.

import { isFeatureOn } from "../features.js";
import { explainIssue, isOnlyResumable } from "./run-advice.js";
import { summaryIssueTest } from "./summarize-progress.js";
import { LOCALE, t } from "../i18n.js";
import { apiFetch, esc, relativeTimeHtml, renderCurrentView, showToast } from "../core.js";
import { dashboardRowHtml } from "./status-rows.js";

const navAction = (view, label) => ({ label, attrs: `data-nav-view="${view}"` });

function failedRow(id, concept, name, message, view, label) {
  const row = { id, concept, name, health: "degraded", state: t("dashboardSessionCards.checkFailed"), note: message, fix: null, stop: false };
  return { row, html: dashboardRowHtml(row, { extraActions: [navAction(view, label)] }) };
}

/** Short text for the index part of the last run (import and search preparation). */
function indexRunText(run) {
  const parts = [];
  const imports = run.steps.filter((step) => step.name === "import");
  if (imports.length) {
    const done = imports.filter((step) => step.result === "ok" || step.result === "skipped").length;
    parts.push(done === imports.length ? t("dashboardSessionCards.docsChecked", { count: done }) : t("dashboardSessionCards.docsImported", { done, total: imports.length }));
  }
  const embed = run.steps.find((step) => step.name === "embed");
  if (embed) parts.push(embed.result === "ok" ? t("dashboardSessionCards.searchReady") : embed.result === "timeout" || embed.result.startsWith("exit") ? t("dashboardSessionCards.searchPrepStopped", { detail: embed.detail ? ` (${embed.detail})` : "" }) : t("dashboardSessionCards.searchPrepFailed"));
  return parts.join(" · ");
}

/** Document index row: registered folders and the last import and search preparation result. */
export function indexCard(folders, progress, errorMessage) {
  if (errorMessage) return failedRow("index", "index", t("dashboardSessionCards.indexName"), errorMessage, "folders", t("dashboardSessionCards.openIndex"));
  const list = Array.isArray(folders) ? folders : [];
  const totalDocs = list.reduce((sum, folder) => sum + (folder.docCount ?? 0), 0);
  const errorCount = list.filter((folder) => folder.status === "error").length;
  const missingCount = list.filter((folder) => folder.status === "missing").length;
  const indexingCount = list.filter((folder) => folder.status === "indexing").length;
  const health = errorCount > 0 ? "error" : list.length === 0 || missingCount > 0 ? "degraded" : "running";
  const state = errorCount > 0 ? t("dashboardSessionCards.errorCount", { count: errorCount }) : indexingCount > 0 ? t("dashboardSessionCards.indexing") : list.length === 0 ? t("dashboardSessionCards.noFolders") : missingCount > 0 ? t("dashboardSessionCards.missingCount", { count: missingCount }) : t("dashboardSessionCards.ok");
  const run = progress?.run;
  const last = run && !progress.isRunning ? indexRunText(run) : "";
  const folderText = list.length === 0 ? t("dashboardSessionCards.noRegisteredFolders") : t("dashboardSessionCards.folderSummary", { folders: list.length, docs: totalDocs.toLocaleString(LOCALE), missing: missingCount ? t("dashboardSessionCards.missingSuffix", { count: missingCount }) : "" });
  const lines = [esc(folderText), last ? t("dashboardSessionCards.recent", { time: relativeTimeHtml(run.finishedAt ?? run.startedAt), text: esc(last) }) : ""];
  const status = indexingCount > 0 && health === "running" ? "progress" : undefined;
  const row = { id: "index", concept: "index", name: t("dashboardSessionCards.indexName"), health, state, status, lines, note: [folderText, last].filter(Boolean).join(" · "), fix: null, stop: false };
  return { row, html: dashboardRowHtml(row, { extraActions: [navAction("folders", health !== "running" ? t("dashboardSessionCards.fixIndex") : t("dashboardSessionCards.openIndex"))] }) };
}

/** Session storage row: whether conversations are saved, how many sessions gbrain holds, when the last one was saved. */
export function sessionStoreCard(capture, sessions, errorMessage) {
  if (errorMessage) return failedRow("store", "store", t("dashboardSessionCards.storeName"), errorMessage, "sessions", t("dashboardSessionCards.openSessions"));
  const totals = sessions?.totals;
  // While the feature panel previews saving, the row shows how it will look; nothing is stored yet
  const isPreview = isFeatureOn("conversationSaving");
  const auto = isPreview ? { ...capture?.autoSave, isOn: true } : capture?.autoSave;
  const isOff = capture?.sessions === false;
  // Claude Code or Codex is connected but their conversations are not being saved: said here with the button that turns it on
  const isUnsaved = !isOff && auto?.isOn === false && auto.tools.length > 0;
  const isEmpty = totals && totals.sessions === 0;
  // No tool to save from: nothing is promised, the row says so and whether saving is on
  const hasNoTool = !isOff && auto?.hasConnectedTool === false;
  // Every connected tool is left to gbrain's own hooks: the line below says that, and no save of ours is promised
  const isLeftToHooks = auto?.toolsWithOwnHooks.length > 0 && auto.tools.length === 0;
  const failure = !isOff && auto?.isOn ? auto.failure : null;
  const health = isOff || isUnsaved || hasNoTool || failure ? "degraded" : "running";
  const state = isOff ? t("dashboardSessionCards.off") : hasNoTool ? t("dashboardSessionCards.noTool") : isUnsaved ? t("dashboardSessionCards.notSaved") : isEmpty ? t("dashboardSessionCards.noSessions") : t("dashboardSessionCards.liveSaving");
  const note = isOff ? t("dashboardSessionCards.captureOffNote") : hasNoTool ? t(auto.isOn ? "dashboardSessionCards.noToolOnNote" : "dashboardSessionCards.noToolOffNote") : isUnsaved ? t("dashboardSessionCards.notSavedNote") : !totals ? t("dashboardSessionCards.readFailedNote") : isEmpty && !isLeftToHooks ? t("dashboardSessionCards.waitingNote") : "";
  const summary = totals && !isEmpty ? t("dashboardSessionCards.storeSummary", { count: esc(totals.sessions.toLocaleString(LOCALE)), time: relativeTimeHtml(auto?.lastSavedAt ?? totals.newestAt) }) : "";
  const lines = [note ? esc(note) : summary].filter(Boolean);
  if (failure) lines.unshift(saveFailingHtml(failure));
  if (isPreview) lines.unshift(esc(t("features.panel.previewNote")));
  if (auto?.toolsWithOwnHooks.length) lines.push(esc(t("dashboardSessionCards.ownHooksNote", { tools: auto.toolsWithOwnHooks.join(", ") })));
  const row = { id: "store", concept: "store", name: t("dashboardSessionCards.storeName"), health, state, status: isOff ? "off" : undefined, lines, note, soft: !failure, fix: null, stop: false };
  const turnOn = isUnsaved ? [{ label: t("dashboardSessionCards.turnOn"), attrs: "data-autosave-on" }] : [];
  return { row, html: dashboardRowHtml(row, { extraActions: [...turnOn, hasNoTool ? navAction("harnesses", t("dashboardSessionCards.connectTool")) : navAction("sessions", t("dashboardSessionCards.openSessions"))] }) };
}

/** The dashboard row and the settings row say the same thing. */
export function saveFailingHtml(failure) {
  const isJustNow = Date.now() - Date.parse(failure.since) < 60_000;
  const since = isJustNow ? "" : t("dashboardSessionCards.saveFailingSince", { time: relativeTimeHtml(failure.since) });
  const cause = failure.folder ? t("dashboardSessionCards.saveFailingFolder", { folder: esc(failure.folder) }) : t("dashboardSessionCards.saveFailingCause", { reason: esc(failure.reason) });
  return `<span class="save-failing">${t("dashboardSessionCards.saveFailing", { count: esc(String(failure.count)), since })} ${cause}</span>`;
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-autosave-on]");
  if (!button) return;
  button.disabled = true;
  void apiFetch("/api/capture", { method: "POST", body: JSON.stringify({ sessions: true, autoSave: true }) })
    .catch((error) => showToast(error.message, "err"))
    .finally(() => void renderCurrentView());
});

const DAY_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_TEXT = { mon: t("dashboardSessionCards.dayMon"), tue: t("dashboardSessionCards.dayTue"), wed: t("dashboardSessionCards.dayWed"), thu: t("dashboardSessionCards.dayThu"), fri: t("dashboardSessionCards.dayFri"), sat: t("dashboardSessionCards.daySat"), sun: t("dashboardSessionCards.daySun") };

function daysLabel(days) {
  const picked = DAY_ORDER.filter((day) => days.includes(day));
  if (picked.length === 7) return t("dashboardSessionCards.everyDay");
  if (picked.join() === "mon,tue,wed,thu,fri") return t("dashboardSessionCards.weekdays");
  return picked.map((day) => DAY_TEXT[day]).join("·");
}

/** Actual schedule days and times (there can be several). */
function scheduleLabel(capture) {
  if (!capture || capture.schedule === "manual") return t("dashboardSessionCards.manualRun");
  const times = capture.scheduleTimes?.length ? capture.scheduleTimes : [capture.scheduleTime || "18:00"];
  const days = capture.scheduleDays?.length ? `${daysLabel(capture.scheduleDays)} ` : "";
  return capture.schedule === "hourly" ? t("dashboardSessionCards.hourly", { days }) : `${days}${[...times].sort().join("·")}`;
}

/** Short text for the summary part of the last run. */
function summaryRunText(run) {
  const summary = run.summarize;
  return summary ? t("dashboardSessionCards.summaryResult", { count: summary.summarized, failed: summary.failed ? t("dashboardSessionCards.failedSuffix", { count: summary.failed }) : "" }) : "";
}

/** Turn a raw issue into readable text. */
function friendlyIssue(issue) {
  return explainIssue(issue).text;
}

/** Session summary row: summarized and pending counts, progress, schedule and last result. */
export function sessionSummaryCard(capture, progress, sessions, errorMessage) {
  if (errorMessage) return failedRow("summary", "summary", t("dashboardSessionCards.summaryName"), errorMessage, "sessions", t("dashboardSessionCards.openSessions"));
  const run = progress?.run;
  const summary = run?.summarize;
  const failedCount = summary?.failed ?? 0;
  const totals = sessions?.totals;
  const isWorking = Boolean(progress?.isRunning && summary && (summary.phase === "reading" || summary.phase === "summarizing"));
  // Only the summary's own problems; import and embed problems belong to the index row
  const issues = run ? run.issues.filter(summaryIssueTest(run)) : [];
  const hasIssues = Boolean(run && !progress.isRunning && ((issues.length > 0 && !isOnlyResumable(issues)) || failedCount > 0));
  const stop = summary?.stoppedBy;
  const health = isWorking ? "maintenance" : hasIssues || stop ? "degraded" : "running";
  const state = stop && !isWorking ? t("dashboardSessionCards.stoppedMidway") : isWorking ? (summary.total ? t("dashboardSessionCards.summarizingProgress", { done: summary.done, total: summary.total }) : t("dashboardSessionCards.startingSummary")) : hasIssues ? t("dashboardSessionCards.needsCheck") : capture?.schedule === "manual" ? t("dashboardSessionCards.manual") : t("dashboardSessionCards.auto");
  const counts = totals ? t("dashboardSessionCards.counts", { summarized: totals.summarized.toLocaleString(LOCALE), pending: totals.pending.toLocaleString(LOCALE) }) : "";
  const isQueued = Boolean(progress?.isRunning) && !isWorking;
  const lastLine = !run ? esc(t("dashboardSessionCards.noRunHistory")) : isWorking ? esc(t("dashboardSessionCards.processed", { done: summary.done, total: summary.total, current: summary.current ? ` · ${summary.current.title}` : "" })) : isQueued ? esc(t("dashboardSessionCards.summaryAfterIndex")) : t("dashboardSessionCards.recent", { time: relativeTimeHtml(run.finishedAt ?? run.startedAt), text: esc(summaryRunText(run)) }).replace(/ · $/, "");
  const friendly = hasIssues && issues.length ? friendlyIssue(issues[0]) : "";
  const problem = [friendly, stop && !isWorking ? stop.action : ""].filter(Boolean).join(" · ");
  // A problem outranks the schedule: the second line says what to do
  const lines = [esc(counts), problem ? esc(problem) : lastLine];
  const note = [counts, scheduleLabel(capture), problem].filter(Boolean).join(" · ");
  const status = isQueued ? "waiting" : stop && !isWorking ? "onHold" : undefined;
  const isProblem = hasIssues;
  const row = { id: "summary", concept: "summary", name: t("dashboardSessionCards.summaryName"), health, state, status, lines, note, soft: !hasIssues && !stop, fix: null, stop: false };
  return { row, html: dashboardRowHtml(row, { extraActions: [navAction("sessions", isProblem ? t("dashboardSessionCards.fixSessions") : t("dashboardSessionCards.openSessions"))] }) };
}
