// The run card of a screen: it follows the maintenance run stage by stage and stays as the result of the last run.
// Scope "index" (document index screen): import and embed, with the folders that failed. Scope "summary" (session summary screen):
// summarize and retention, session by session, with how many sessions were summarized, skipped or failed (and why).
// While the run goes on it has a stop button; after it ends it says what to do next (run-advice.js).

import { apiFetch, closeModal, esc, fmtTime, navigateTo, openModal, productName, renderCurrentView, showToast } from "../core.js";
import { icon } from "../icons.js";
import { LOCALE, t } from "../i18n.js";
import { bindFailureGroups, failureGroupHtml } from "./failure-group.js";
import { adviceHtml, bindAdvice, isOnlyResumable, stageDetailText } from "./run-advice.js";
import { errorCard } from "../loader.js";

const IDLE_EVERY_TICKS = 15;
const POLL_MS = 1000;
const STATE_ICON = { pending: "circle", running: "progress", done: "check", skipped: "minus", failed: "close" };
export const STATE_TEXT = {
  pending: t("summarizeProgress.statePending"),
  running: t("summarizeProgress.stateRunning"),
  done: t("summarizeProgress.stateDone"),
  skipped: t("summarizeProgress.stateSkipped"),
  failed: t("summarizeProgress.stateFailed"),
};
export const TRIGGER_TEXT = {
  manual: t("summarizeProgress.triggerManual"),
  schedule: t("summarizeProgress.triggerSchedule"),
  background: t("summarizeProgress.triggerBackground"),
  recovery: t("summarizeProgress.triggerRecovery"),
};

/** What each screen shows of a run: its concept, the stages it owns and the card titles (running, finished). */
const SCOPES = {
  index: {
    stages: ["import", "embed"],
    titles: [t("summarizeProgress.indexTitleRunning"), t("summarizeProgress.indexTitleLast")],
    done: t("summarizeProgress.indexDone"),
    stop: t("summarizeProgress.indexStop"),
  },
  summary: {
    stages: ["summarize", "retention"],
    titles: [t("summarizeProgress.summaryTitleRunning"), t("summarizeProgress.summaryTitleLast")],
    done: t("summarizeProgress.summaryDone"),
    stop: t("summarizeProgress.summaryStop"),
  },
};

let timer = null;
/** The run the card follows ended while the user was on this screen: refresh the other cards once. */
let isFollowingRun = false;

export function progressSlotHtml(id = "sum-progress") {
  return `<div id="${id}" class="slot"></div>`;
}

function stopTimers() {
  clearInterval(timer);
  timer = null;
}

export function fmtDuration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return t("summarizeProgress.durationSeconds", { s: seconds });
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? t("summarizeProgress.durationMinutes", { m: minutes, s: seconds % 60 })
    : t("summarizeProgress.durationHours", { h: Math.floor(minutes / 60), m: minutes % 60 });
}

/** The stage names start with their concept ("Concept · Step"); inside a concept group only the part after it is shown. */
const shortLabel = (label) => label.split(" · ").pop();

function stageListHtml(stages) {
  return `<ol class="sum-stages">${stages
    .map((stage) => `<li class="sum-stage sum-stage-${esc(stage.state)}"><span class="sum-mark" aria-hidden="true">${icon(STATE_ICON[stage.state])}</span><span class="sum-stage-name">${esc(shortLabel(stage.label))}</span><span class="muted">${esc(STATE_TEXT[stage.state])}${stageDetailText(stage) ? ` · ${esc(stageDetailText(stage))}` : ""}</span></li>`)
    .join("")}</ol>`;
}

/** Sessions handled so far; an engine without `done` gets the sum of its parts. */
const doneOf = (summary) => summary.done ?? summary.summarized + summary.unchanged + summary.failed;

function barHtml(summary, label = t("summarizeProgress.summaryTitleRunning")) {
  if (!summary || summary.total === 0) return `<div class="progress-track" role="progressbar" aria-label="${label}" aria-busy="true"><div class="progress-fill progress-indeterminate"></div></div>`;
  const done = doneOf(summary);
  const pct = Math.round((done / summary.total) * 100);
  return `<div class="progress-track" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="${summary.total}" aria-valuenow="${done}"><div class="progress-fill" style="width:${pct}%;"></div></div>`;
}

/** The run stopped early on its own (a breaker, not one session's failure): a calm amber note with what to do. */
function stoppedByHtml(summary) {
  const stop = summary?.stoppedBy;
  if (!stop) return "";
  return `<div class="sum-banner" role="status"><strong>${esc(stop.message)}</strong>${stop.action ? `<div>${esc(stop.action)}</div>` : ""}</div>`;
}

function countsHtml(summary) {
  return `<div class="sum-counts"><span class="sum-big" title="${t("summarizeProgress.sessionsDoneTitle")}">${doneOf(summary)} / ${summary.total}</span><span>${t("summarizeProgress.sessionsHandled")}</span><span class="pill pill-ok">${t("summarizeProgress.pillSummarized", { n: summary.summarized })}</span><span class="pill pill-muted">${t("summarizeProgress.pillSkipped", { n: summary.unchanged })}</span><span class="pill ${summary.failed ? "pill-err" : "pill-muted"}">${t("summarizeProgress.pillFailed", { n: summary.failed })}</span>${summary.givenUp ? `<span class="pill pill-warn" title="${t("summarizeProgress.givenUpTitle")}">${t("summarizeProgress.pillGivenUp", { n: summary.givenUp })}</span>` : ""}${summary.fallbackUsed ? `<span class="pill pill-muted" title="${t("summarizeProgress.fallbackTitle")}">${t("summarizeProgress.pillFallback", { n: summary.fallbackUsed })}</span>` : ""}</div>`;
}

/** Document index run: folder import progress (folders handled / total, the folder being imported now) and search preparation (embedding) progress. */
function indexBodyHtml(run, running) {
  const imports = run.steps.filter((step) => step.name === "import");
  const total = Math.max(run.importing?.length ?? 0, imports.length);
  const finished = imports.filter((step) => step.result !== "running");
  const failed = finished.filter((step) => step.result !== "ok" && step.result !== "skipped").length;
  const now = running ? run.importing?.[finished.length]?.folder : null;
  const embed = run.steps.find((step) => step.name === "embed")?.progress;
  const importBlock = total
    ? `${barHtml({ total, done: finished.length }, t("summarizeProgress.indexTitleRunning"))}<div class="sum-counts"><span class="sum-big" title="${t("summarizeProgress.foldersDoneTitle")}">${finished.length} / ${total}</span><span>${t("summarizeProgress.foldersHandled")}</span><span class="pill pill-ok">${t("summarizeProgress.pillIndexed", { n: finished.length - failed })}</span><span class="pill ${failed ? "pill-err" : "pill-muted"}">${t("summarizeProgress.pillFailed", { n: failed })}</span></div>${now ? `<div class="sum-now">${t("summarizeProgress.indexingNow")} <strong class="mono">${esc(now)}</strong></div>` : ""}`
    : running && !embed ? barHtml(null, t("summarizeProgress.indexTitleRunning")) : "";
  const embedBlock = embed && embed.total ? `<div class="sum-now muted">${t("summarizeProgress.searchPrep", { done: embed.done.toLocaleString(LOCALE), total: embed.total.toLocaleString(LOCALE) })}</div>${barHtml({ total: embed.total, done: embed.done }, t("summarizeProgress.searchPrepBar"))}` : "";
  return `${importBlock}${embedBlock}`;
}

const cancelledHtml = `<div class="sum-block muted">${icon("stop", { size: 14 })} ${t("summarizeProgress.cancelledByUser")}</div>`;
// Runs stored before `summaryIssues` existed carry the English prefix.
export const summaryIssueTest = (run) => {
  const known = new Set(run.summaryIssues ?? []);
  return (issue) => known.has(issue) || issue.startsWith("summarize: ");
};

/** After a run: the pages it wrote and the sessions that failed (summary scope), or what is left to do about the index (index scope). */
function resultHtml(scope, run, summary) {
  if (run.cancelled) return cancelledHtml;
  const isSummaryIssue = summaryIssueTest(run);
  if (scope === "index") return adviceHtml(run.issues.filter((issue) => !isSummaryIssue(issue)));
  const failures = summary?.failures ?? [];
  if (!failures.length) return "";
  return failureGroupHtml({ key: "sum", count: failures.length, items: failures, retry: { attr: "data-retry-summary", disabled: !failures.some((failure) => failure.sessionId) } });
}

function elapsedText(run) {
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Date.now();
  return fmtDuration(end - Date.parse(run.startedAt));
}

/** The pill and whether the run needs attention, for what this scope shows of it. */
function outcome(scope, progress) {
  const { run, isRunning: running } = progress;
  const summary = run.summarize;
  const isSummaryIssue = summaryIssueTest(run);
  const other = run.issues.filter((issue) => !isSummaryIssue(issue));
  if (running) return { cls: "pill-info", text: run.cancelled ? t("summarizeProgress.outcomeStopping") : t("summarizeProgress.stateRunning") };
  if (run.cancelled) return { cls: "pill-muted", text: t("summarizeProgress.outcomeStopped") };
  const hasProblem = scope === "index" ? other.length > 0 : (summary?.failed ?? 0) > 0 || run.issues.some(isSummaryIssue) || Boolean(summary?.stoppedBy);
  if (!hasProblem) return { cls: "pill-ok", text: t("summarizeProgress.outcomeFinished") };
  if (scope === "index" && isOnlyResumable(other)) return { cls: "pill-info", text: t("summarizeProgress.outcomeInterrupted") };
  return { cls: "pill-warn", text: t("summarizeProgress.outcomeNeedsCheck") };
}

/** The card for a progress answer; null is drawn before the engine has answered at all. Empty when this run did not touch the scope's stages. */
export function progressCardHtml(progress, scopeKey = "summary") {
  const scope = SCOPES[scopeKey];
  if (!progress) {
    return `<div class="card sum-card" aria-busy="true"><div class="card-header"><span class="card-title">${scope.titles[0]}</span><span class="pill pill-info">${t("summarizeProgress.starting")}</span></div>${barHtml(null)}<div class="muted" style="margin-top:8px;">${t("summarizeProgress.startingWait")}</div></div>`;
  }
  const { run, stages: allStages, isRunning: running } = progress;
  const stages = allStages.filter((stage) => scope.stages.includes(stage.id));
  const summary = run.summarize;
  // A run that did not plan this scope's stages (a summary-only run on the index screen) has nothing to show here.
  const involved = run.planned ? run.planned.some((name) => scope.stages.includes(name)) : run.cancelled || stages.some((stage) => stage.state !== "skipped");
  if (!stages.length || !involved) {
    // Another screen's work was the latest run: show the last one of this screen instead of nothing.
    const kept = !running && progress.kept?.[scopeKey];
    return kept ? progressCardHtml(kept, scopeKey) : "";
  }
  const pill = outcome(scopeKey, progress);
  const isSummary = scopeKey === "summary";
  const model = isSummary && summary && summary.provider !== "none" ? `<span class="mono" title="${t("summarizeProgress.modelTitle")}">${esc(summary.provider)}/${esc(summary.model)}</span>` : "";
  const now = isSummary && running && summary?.current ? `<div class="sum-now">${t("summarizeProgress.summarizingNow")} <strong>${esc(summary.current.title)}</strong></div>` : isSummary && running && summary?.phase === "reading" ? `<div class="sum-now muted">${t("summarizeProgress.readingSessions")}</div>` : "";
  const body = isSummary ? `${stoppedByHtml(summary)}${summary ? `${barHtml(summary)}${countsHtml(summary)}` : running ? barHtml(null) : ""}${now}` : indexBodyHtml(run, running);
  return `
    <div class="card sum-card" ${running ? 'aria-busy="true"' : ""}>
      <div class="card-header">
        <div><span class="card-title">${scope.titles[running ? 0 : 1]}</span> <span class="pill ${pill.cls}">${pill.text}</span> ${model}</div>
        <div class="row" style="gap:10px;"><span class="muted">${esc(TRIGGER_TEXT[run.trigger] ?? run.trigger)} · ${t("summarizeProgress.startedAt", { time: esc(fmtTime(run.startedAt)) })} · ${running ? t("summarizeProgress.elapsed") : t("summarizeProgress.tookTime")} <span class="sum-elapsed">${esc(elapsedText(run))}</span></span>${running && !run.cancelled ? `<button class="btn btn-danger btn-sm" type="button" data-stop-run title="${t("summarizeProgress.stopButtonTitle")}">${icon("stop", { size: 14 })}<span>${scope.stop}</span></button>` : ""}</div>
      </div>
      ${body}
      ${stageListHtml(stages)}
      ${running ? "" : resultHtml(scopeKey, run, summary)}
    </div>`;
}

function draw(card, progress, scope, signal) {
  card.innerHTML = progressCardHtml(progress, scope);
  // A run of the other screen's work leaves this card empty while the run buttons are off: say why.
  if (progress?.isRunning && !card.innerHTML.trim()) {
    const active = progress.stages.find((stage) => stage.state === "running");
    card.innerHTML = `<div class="sum-banner" role="status">${t("summarizeProgress.busyElsewhere", { stage: esc(active?.label ?? TRIGGER_TEXT[progress.run.trigger] ?? "") })}</div>`;
  }
  bindFailureGroups(card);
  for (const button of card.querySelectorAll("[data-retry-summary]")) button.addEventListener("click", () => void retryFailed(card, button, scope, signal));
  // A button that starts the run is off while one runs.
  if (progress) for (const button of document.querySelectorAll("[data-run-start]")) button.disabled = progress.isRunning;
  bindAdvice(card, navigateTo);
  for (const button of card.querySelectorAll("[data-stop-run]")) button.addEventListener("click", () => stopRun(button));
}

/** Summarizes only the failed sessions again. The progress card follows the new run right away. */
async function retryFailed(card, button, scope, signal) {
  button.disabled = true;
  try {
    await apiFetch("/api/maintenance/retry-failed", { method: "POST", body: "{}" });
  } catch (error) {
    showToast(error.message, "err");
    if (error.code !== "already_running") {
      button.disabled = false;
      return;
    }
  }
  await mountProgressCard(card, signal, { scope, starting: true });
}

/** Stops the running work. The queue restarts the gbrain server on its own. */
function stopRun(button) {
  openModal({
    title: t("summarizeProgress.stopModalTitle"),
    bodyHtml: `<p>${t("summarizeProgress.stopModalBody1")}</p><p>${t("summarizeProgress.stopModalBody2")}</p>`,
    footerButtons: [
      { label: t("summarizeProgress.stopModalContinue"), onClick: () => closeModal() },
      { label: t("summarizeProgress.stopModalConfirm"), cls: "btn-danger", onClick: () => (closeModal(), void cancelRun(button)) },
    ],
  });
}

async function cancelRun(button) {
  button.disabled = true;
  try {
    const result = await apiFetch("/api/maintenance/cancel", { method: "POST", body: "{}" });
    showToast(result.cancelled ? t("summarizeProgress.toastStopping") : t("summarizeProgress.toastNothingRunning"));
  } catch (error) {
    button.disabled = false;
    showToast(error.message, "err");
  }
}

/** Reads the run once and draws it; true while it is still running. */
async function poll(card, signal, scope) {
  try {
    const progress = await apiFetch("/api/maintenance/progress", { signal });
    if (!card.isConnected || signal.aborted) return false;
    if (!progress.run) {
      card.innerHTML = "";
      return false;
    }
    draw(card, progress, scope, signal);
    if (progress.isRunning) {
      isFollowingRun = true;
      return true;
    }
    if (isFollowingRun) {
      isFollowingRun = false;
      const summary = progress.run.summarize;
      const failed = scope === "summary" && summary?.failed;
      const end = outcome(scope, progress);
      // A stopped or troubled run must not be announced as finished.
      if (failed) showToast(t("summarizeProgress.toastSummaryDoneFailed", { n: summary.failed }), "err");
      else if (progressCardHtml(progress, scope)) showToast(end.cls === "pill-ok" ? SCOPES[scope].done : `${SCOPES[scope].titles[1]} · ${end.text}`, end.cls === "pill-warn" ? "err" : "ok");
      // The lists and numbers of the screen move on with the run.
      await renderCurrentView();
    }
    return false;
  } catch (error) {
    if (error.name === "AbortError") return false;
    // One failed answer (the server restarts between stages) does not end the following.
    card.innerHTML = errorCard(error.message, { title: t("summarizeProgress.loadFailedTitle", { title: SCOPES[scope].titles[0] }) });
    return isFollowingRun && card.isConnected && !signal.aborted;
  }
}

/** Follows the run in the card: reads it now, then every second while it runs. `starting` draws the card before the first answer. */
export async function mountProgressCard(card, signal, { scope = "summary", starting = false } = {}) {
  if (!card) return;
  stopTimers();
  if (starting) {
    isFollowingRun = true;
    draw(card, null, scope, signal);
  }
  signal.addEventListener("abort", stopTimers, { once: true });
  let isActive = await poll(card, signal, scope);
  let idleTicks = 0;
  timer = setInterval(async () => {
    // Idle, it looks only now and then, so a run that starts later is still noticed
    if (!isActive && ++idleTicks % IDLE_EVERY_TICKS !== 0) return;
    if (signal.aborted || !card.isConnected) return stopTimers();
    isActive = await poll(card, signal, scope);
  }, POLL_MS);
}
