// HTML of the "find suggested folders" card (state and events live in folders-discover.js).

import { LOCALE, t } from "../i18n.js";
import { esc, estimateIndexText, fmtBytes, fmtTime } from "../core.js";

export const CATEGORY_META = {
  work_docs: { label: t("foldersDiscoverView.catWorkDocs"), cls: "pill-info" },
  code_docs: { label: t("foldersDiscoverView.catCodeDocs"), cls: "pill-ok" },
  notes: { label: t("foldersDiscoverView.catNotes"), cls: "pill-warn" },
  noise: { label: t("foldersDiscoverView.catNoise"), cls: "pill-muted" },
};
const PHASE_TEXT = {
  priority: t("foldersDiscoverView.phasePriority"),
  drives: t("foldersDiscoverView.phaseDrives"),
  sweep: t("foldersDiscoverView.phaseSweep"),
  ai: t("foldersDiscoverView.phaseAi"),
};
const LIMIT_TEXT = {
  time: t("foldersDiscoverView.limitTime"),
  dirs: t("foldersDiscoverView.limitDirs"),
  entries: t("foldersDiscoverView.limitEntries"),
};

export function isRunning(status) {
  return status === "scanning" || status === "asking_ai";
}

function fmtSeconds(ms) {
  return t("foldersDiscoverView.seconds", { n: (ms / 1000).toFixed(ms < 10000 ? 1 : 0) });
}

function prettyJson(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 1);
  } catch {
    // The preview was cut at a fixed length; show it as it is.
    return text;
  }
}

export function privacyHtml(view) {
  const endpoint = view?.ai?.endpoint ? `<span class="mono">${esc(view.ai.endpoint)}</span>` : t("foldersDiscoverView.defaultEndpoint");
  const preview = view?.preview
    ? `<details class="discover-preview"><summary>${t("foldersDiscoverView.previewSummary")}</summary><pre class="mono">${esc(prettyJson(view.preview))}</pre></details>`
    : "";
  return `
    <div class="muted discover-privacy">
      <strong>${t("foldersDiscoverView.privacyTitle")}</strong> · ${t("foldersDiscoverView.privacyReads")}
      ${t("foldersDiscoverView.privacyAi", { endpoint })}
      ${t("foldersDiscoverView.privacyNothing")}
      ${preview}
    </div>`;
}

function remainingSeconds(batch, ai, now) {
  const elapsed = (now - Date.parse(batch.startedAt)) / 1000;
  return Math.max(0, Math.round(ai.timeoutSeconds - elapsed));
}

function batchChipHtml(batch, ai, now) {
  const head = t("foldersDiscoverView.batchHead", { index: batch.index, size: batch.size });
  if (batch.status === "done") return `<span class="pill pill-ok">${head} · ${t("foldersDiscoverView.seconds", { n: batch.seconds })}</span>`;
  if (batch.status === "failed") return `<span class="pill pill-err" title="${esc(batch.reason ?? "")}">${head} · ${t("foldersDiscoverView.batchFailedAt", { n: batch.seconds ?? 0 })}</span>`;
  if (batch.status === "running") return `<span class="pill pill-info">${head} · ${t("foldersDiscoverView.batchRunning", { n: remainingSeconds(batch, ai, now) })}</span>`;
  return `<span class="pill pill-muted">${head} · ${t("foldersDiscoverView.batchWaiting")}</span>`;
}

/** The merge status line (grouping similar folders into patterns). */
function mergeHtml(merge) {
  if (!merge || merge.status === "skipped") return "";
  const texts = {
    running: t("foldersDiscoverView.mergeRunning"),
    used: `${t("foldersDiscoverView.mergeUsed", { proposed: merge.proposed, accepted: merge.accepted })}${merge.dropped ? t("foldersDiscoverView.mergeDropped", { n: merge.dropped }) : ""}`,
    none: t("foldersDiscoverView.mergeNone"),
    failed: t("foldersDiscoverView.mergeFailed"),
  };
  return `<div class="muted discover-merge">${esc(texts[merge.status] ?? "")}${merge.reason ? ` — ${esc(merge.reason)}` : ""}</div>`;
}

/** The AI badge, the per-request chips, and for failed requests what failed, after how long, and a retry button. */
export function aiStatusHtml(ai, now) {
  if (!ai || ai.status === "pending") return "";
  const labels = {
    running: { text: t("foldersDiscoverView.aiRunning"), cls: "pill-info" },
    used: { text: `${t("foldersDiscoverView.aiUsed")}${ai.model ? ` (${ai.model})` : ""}`, cls: "pill-ok" },
    partial: { text: t("foldersDiscoverView.aiPartial"), cls: "pill-warn" },
    fallback: { text: t("foldersDiscoverView.aiFallback"), cls: "pill-warn" },
    skipped: { text: t("foldersDiscoverView.aiSkipped"), cls: "pill-muted" },
  };
  const label = labels[ai.status];
  const failed = ai.batchList.filter((batch) => batch.status === "failed");
  const cached = ai.cached ? `<span class="muted"> · ${t("foldersDiscoverView.aiCached", { n: ai.cached })}</span>` : "";
  const reason = ai.reason && !failed.length ? `<span class="muted"> — ${esc(ai.reason)}</span>` : "";
  const chips = ai.batchList.length > 1 || failed.length ? `<div class="discover-chips">${ai.batchList.map((batch) => batchChipHtml(batch, ai, now)).join("")}</div>` : "";
  const failures = failed.length
    ? `<div class="discover-failures">${failed.map((batch) => `<div>${t("foldersDiscoverView.batchFailure", { index: batch.index, total: ai.batches, size: batch.size, seconds: batch.seconds ?? 0, reason: esc(batch.reason ?? "") })}</div>`).join("")}<div class="muted">${t("foldersDiscoverView.failedFallbackNote")}</div></div>`
    : "";
  const retry = failed.length && ai.status !== "running" ? `<button class="btn btn-sm" type="button" data-act="retry-ai">${t("foldersDiscoverView.retryAi")}</button>` : "";
  return `<div class="discover-ai"><span class="pill ${label.cls}">${esc(label.text)}</span>${cached}${reason}${retry}${chips}${failures}${mergeHtml(ai.merge)}</div>`;
}

function skippedText(counters) {
  const parts = [
    counters.skippedDenied ? t("foldersDiscoverView.skipDenied", { n: counters.skippedDenied }) : "",
    counters.skippedLong ? t("foldersDiscoverView.skipLong", { n: counters.skippedLong }) : "",
    counters.skippedLinks ? t("foldersDiscoverView.skipLinks", { n: counters.skippedLinks }) : "",
    counters.skippedOffline ? t("foldersDiscoverView.skipOffline", { n: counters.skippedOffline }) : "",
  ].filter(Boolean);
  return parts.length ? t("foldersDiscoverView.skipped", { parts: parts.join(", ") }) : "";
}

function progressHtml(view) {
  const asking = view.status === "asking_ai";
  const phase = asking ? "ai" : view.phase ?? "priority";
  const counters = view.counters;
  // Only the AI batches have a known total; the folder sweep does not
  const finishedBatches = asking ? view.ai.batchList.filter((batch) => batch.status === "done" || batch.status === "failed").length : 0;
  const isKnown = asking && view.ai.batches > 0;
  const bar = isKnown ? `<div class="progress-fill" style="width:${Math.round((finishedBatches / view.ai.batches) * 100)}%"></div>` : `<div class="progress-fill progress-indeterminate"></div>`;
  const reused = counters.cacheHits ? ` · ${t("foldersDiscoverView.reusedResults", { n: counters.cacheHits.toLocaleString(LOCALE) })}` : "";
  return `
    <div role="status" aria-live="polite">
      <div class="between">
        <div><strong>${esc(PHASE_TEXT[phase] ?? t("foldersDiscoverView.searching"))}</strong>
          <div class="muted">${t("foldersDiscoverView.progressLine", { dirs: counters.scannedDirs.toLocaleString(LOCALE), candidates: view.candidates.length, elapsed: esc(fmtSeconds(view.elapsedMs)) })}${reused}</div></div>
        <button class="btn btn-sm" type="button" data-act="cancel">${t("foldersDiscoverView.cancel")}</button>
      </div>
      <div class="progress-track" style="margin-top:10px;" role="progressbar" aria-busy="true">${bar}</div>
    </div>`;
}

function candidateRowHtml(candidate, checked) {
  const meta = CATEGORY_META[candidate.category] ?? CATEGORY_META.work_docs;
  const id = `discover-${candidate.id}`;
  const files = candidate.sampleFiles.slice(0, 3).join(", ");
  return `
    <tr>
      <td class="check-cell"><input type="checkbox" id="${esc(id)}" data-path="${esc(candidate.path)}" ${checked.has(candidate.path) ? "checked" : ""} aria-label="${esc(t("foldersDiscoverView.addAria", { path: candidate.path }))}"></td>
      <td>
        <label for="${esc(id)}" class="mono">${esc(candidate.path)}</label>
        ${candidate.kind === "pattern" ? `<span class="pill pill-info">${t("foldersDiscoverView.patternPill", { n: esc(candidate.members) })}</span>` : ""}
        <div class="muted">${esc(candidate.reason)}</div>
        <div class="muted">${esc(files)}</div>
      </td>
      <td>${t("foldersDiscoverView.docCount", { n: esc(candidate.mdCount) })}<div class="muted">${esc(fmtBytes(candidate.totalBytes))}</div><div class="muted">${esc(estimateIndexText(candidate.mdCount))}</div></td>
      <td class="muted">${esc(candidate.newestAt ? fmtTime(candidate.newestAt) : "-")}</td>
      <td><span class="pill ${meta.cls}">${esc(meta.label)}</span> <span class="muted" title="${candidate.decidedBy === "ai" ? t("foldersDiscoverView.byAiTitle") : t("foldersDiscoverView.byRulesTitle")}">${candidate.decidedBy === "ai" ? t("foldersDiscoverView.byAi") : t("foldersDiscoverView.byRules")}</span></td>
      <td class="mono muted">${esc(candidate.sourceName)}</td>
    </tr>`;
}

function listHtml(view, checked, useSource) {
  const rows = view.candidates;
  if (!rows.length) return `<div class="muted">${isRunning(view.status) ? t("foldersDiscoverView.emptyRunning") : t("foldersDiscoverView.emptyDone")}</div>`;
  const provisional = view.status === "scanning" ? `<div class="muted" style="margin-bottom:6px;">${t("foldersDiscoverView.provisional")}</div>` : "";
  const count = rows.filter((row) => checked.has(row.path)).length;
  return `
    ${provisional}
    <div class="table-wrap">
      <table class="table discover-table">
        <thead><tr><th class="check-cell"></th><th>${t("foldersDiscoverView.colFolder")}</th><th>${t("foldersDiscoverView.colDocs")}</th><th>${t("foldersDiscoverView.colModified")}</th><th>${t("foldersDiscoverView.colCategory")}</th><th>${t("foldersDiscoverView.colSource")}</th></tr></thead>
        <tbody>${rows.map((row) => candidateRowHtml(row, checked)).join("")}</tbody>
      </table>
    </div>
    <div class="row" style="margin-top:12px;">
      <button class="btn btn-primary" type="button" data-act="add" ${count ? "" : "disabled"}>${t("foldersDiscoverView.addSelected", { n: count })}</button>
      <button class="btn btn-sm" type="button" data-act="select-recommended">${t("foldersDiscoverView.selectRecommended")}</button>
      <button class="btn btn-sm" type="button" data-act="clear">${t("foldersDiscoverView.clearAll")}</button>
      <label class="muted"><input type="checkbox" data-opt="source" ${useSource ? "checked" : ""}> ${t("foldersDiscoverView.useSourceName")}</label>
    </div>`;
}

function resultHeaderHtml(view, now) {
  if (view.status === "failed") return `<div class="flow-failed-note">${t("foldersDiscoverView.searchFailed", { error: esc(view.error ?? "") })}</div>`;
  if (view.status === "cancelled") return `<div class="muted">${t("foldersDiscoverView.cancelled")}</div>`;
  const recommended = view.candidates.filter((item) => item.recommend).length;
  const limit = LIMIT_TEXT[view.truncated] ?? "";
  const skipped = skippedText(view.counters);
  return `
    <div class="muted">${t("foldersDiscoverView.resultLine", { candidates: view.candidates.length, recommended, dirs: view.counters.scannedDirs.toLocaleString(LOCALE), elapsed: esc(fmtSeconds(view.elapsedMs)) })}${limit ? ` · ${esc(limit)}` : ""}${skipped ? ` · ${esc(skipped)}` : ""}</div>
    ${aiStatusHtml(view.ai, now)}`;
}

/** The expanded body: a welcome for a first search, else progress or the result and its list. */
export function bodyHtml(s) {
  const { view, registered } = s;
  if (!view || view.status === "idle") {
    return registered === 0
      ? `<div class="discover-hero"><p>${t("foldersDiscoverView.heroNoFolders")}</p><p class="muted">${t("foldersDiscoverView.heroNote")}</p></div>`
      : `<div class="muted">${t("foldersDiscoverView.introHasFolders")}</div>`;
  }
  if (view.status === "cancelled" || view.status === "failed") return resultHeaderHtml(view, s.now);
  const head = isRunning(view.status) ? `${progressHtml(view)}${view.status === "asking_ai" ? aiStatusHtml(view.ai, s.now) : ""}` : resultHeaderHtml(view, s.now);
  return `${head}<div style="margin-top:12px;">${listHtml(view, s.checked, s.useSource)}</div>`;
}

/** One line of the collapsed card. */
export function summaryHtml(s) {
  const { view } = s;
  const last = view?.finishedAt ? fmtTime(view.finishedAt) : view && isRunning(view.status) ? t("foldersDiscoverView.summarySearching") : t("foldersDiscoverView.summaryNever");
  const fresh = view && !isRunning(view.status) && view.status === "done" ? ` · ${t("foldersDiscoverView.summaryNewCandidates", { n: view.candidates.length })}` : "";
  return `<span class="muted">${t("foldersDiscoverView.summaryLast", { last: esc(last) })}${fresh}</span>`;
}
