// Backfill view: saves AI tool conversations that existed on this PC before install into gbrain.
// One checkbox row per tool profile, a date range (default all), a notice line and a start button. Nothing is imported until the button is pressed.
// While running it shows a progress card and keeps going if the screen is closed. Used by the setup session step (variant "setup") and the session cleanup view (variant "manage").

import { apiFetch, esc, fmtTime, navigateTo, productName, renderCurrentView, showToast } from "../core.js";
import { icon } from "../icons.js";
import { LOCALE, t } from "../i18n.js";
import { bindFailureGroups, failureGroupHtml } from "./failure-group.js";
import { fmtDuration } from "./summarize-progress.js";
import { rowHtml, sectionHtml, segmentedHtml } from "./set-rows.js";
import { isAiMissing } from "./ai-connection.js";

const POLL_MS = 1500;
const PREVIEW_DELAY_MS = 350;
const BADGE = { omp: "omp", pi: "pi", "claude-code": "CC", codex: "CX", antigravity: "AG" };
const ACTIVE = new Set(["running", "stopping", "paused"]);
const num = (value) => Number(value ?? 0).toLocaleString(LOCALE);

const badgeHtml = (tool) => `<span class="tool-badge" aria-hidden="true">${esc(BADGE[tool] ?? tool)}</span>`;
const spanText = (profile) => (profile.oldest ? (profile.oldest === profile.newest ? profile.oldest : `${profile.oldest} ~ ${profile.newest}`) : t("backfill.noSessions"));

function profileRowHtml(profile, checked, disabled) {
  const id = `bf-${profile.id.replace(/[^a-z0-9]+/gi, "-")}`;
  return `
    <div class="set-row">
      <div class="set-text">
        <div class="set-name">${badgeHtml(profile.tool)}<label class="set-label" for="${esc(id)}">${esc(profile.label)}</label><span class="pill pill-muted">${t("backfill.sessionCount", { count: num(profile.sessions) })}</span>${profile.existing ? `<span class="pill pill-ok">${t("backfill.alreadyInside", { count: num(profile.existing) })}</span>` : ""}</div>
        <div class="set-help mono bf-path" title="${esc(profile.path)}">${esc(profile.path)}</div>
        <div class="set-help">${esc(spanText(profile))}${profile.total !== profile.sessions ? ` · ${t("backfill.totalCount", { count: num(profile.total) })}` : ""}</div>
      </div>
      <div class="set-control"><input id="${esc(id)}" class="first-run-check" type="checkbox" data-profile="${esc(profile.id)}" ${checked ? "checked" : ""} ${disabled || !profile.sessions ? "disabled" : ""} aria-label="${esc(t("backfill.importAria", { label: profile.label }))}"></div>
    </div>`;
}

function rangeRowHtml(range, disabled, retentionFrom) {
  const custom = range.mode === "custom";
  const dates = custom
    ? `<input id="bf-from" class="input" type="date" value="${esc(range.from)}" aria-label="${esc(t("backfill.startDate"))}" ${disabled ? "disabled" : ""}><span class="muted">~</span><input id="bf-to" class="input" type="date" value="${esc(range.to)}" aria-label="${esc(t("backfill.endDate"))}" ${disabled ? "disabled" : ""}>`
    : "";
  return rowHtml({ label: t("backfill.rangeLabel"), help: t("backfill.rangeHelp"), control: `${segmentedHtml("bf-range", [["all", retentionFrom ? t("backfill.rangeSince", { date: retentionFrom }) : t("backfill.rangeAll")], ["custom", t("backfill.rangeCustom")]], range.mode, { disabled })}${dates}` });
}

function selectionHtml(state, disabled) {
  const { preview, selected, range } = state;
  const title = state.isTitleShown ? t("backfill.title") : "";
  if (!preview) return sectionHtml({ title }, [rowHtml({ label: t("backfill.scanningLabel"), help: t("backfill.scanningHelp") })]);
  if (!preview.profiles.length) {
    return sectionHtml({ title }, [rowHtml({ label: t("backfill.noneFoundLabel"), help: t("backfill.noneFoundHelp") })]);
  }
  const rows = preview.profiles.map((profile) => profileRowHtml(profile, selected.has(profile.id), disabled));
  const totals = preview.totals;
  const retention = preview.retentionFrom ? ` ${t("backfill.retentionNote", { date: preview.retentionFrom })}` : "";
  rows.push(rangeRowHtml(range, disabled, preview.retentionFrom));
  if (preview.offTimeSessions) rows.push(rowHtml({ label: t("backfill.offTimeLabel"), help: t("backfill.offTimeHelp", { count: num(preview.offTimeSessions) }), forId: "bf-off-time", control: `<input id="bf-off-time" class="first-run-check" type="checkbox" ${state.isOffTimeIncluded ? "checked" : ""} ${disabled ? "disabled" : ""}>` }));
  rows.push(rowHtml({ label: t("backfill.pendingLabel"), help: `${t("backfill.pendingHelp", { sessions: num(totals.sessions), existing: num(totals.existing) })}${totals.empty ? t("backfill.pendingEmpty", { empty: num(totals.empty) }) : ""}${t("backfill.pendingSkip")}${retention}`, control: `<span class="set-value" id="bf-pending">${t("backfill.pendingValue", { count: num(selected.size ? totals.pending : 0) })}</span>` }));
  const canStart = preview.isReady && preview.isCaptureOn && selected.size > 0 && totals.pending > 0 && !disabled;
  const why = !preview.isReady ? t("backfill.whyNotReady", { product: productName() }) : !preview.isCaptureOn ? "" : !selected.size ? t("backfill.whyNoneSelected") : totals.pending === 0 ? t("backfill.whyNothingNew") : "";
  const captureOff = preview.isCaptureOn ? "" : `<div class="sum-banner" role="status">${t("backfill.captureOff")} <button class="btn btn-sm" type="button" data-bf="settings">${t("backfill.changeSettings")}</button></div>`;
  return `
    ${sectionHtml({ title, about: state.isTitleShown ? t("backfill.about", { product: productName() }) : "" }, rows)}
    <div class="bf-actions">
      ${captureOff}<div class="muted bf-notice">${esc(t(state.hasNoAi ? "backfill.noticeNoAi" : "backfill.notice", { product: productName() }))}</div>
      <div class="row">
        <button class="btn btn-primary" type="button" data-bf="start" ${canStart ? "" : "disabled"}>${icon("download", { size: 15 })}<span>${t("backfill.startButton")}</span></button>
        ${state.variant === "setup" ? `<button class="btn btn-ghost" type="button" data-bf="later">${t("backfill.later")}</button>` : ""}
        ${why ? `<span class="muted">${esc(why)}</span>` : ""}
      </div>
    </div>`;
}

const STATE_PILL = { running: ["pill-info", t("backfill.stateRunning")], stopping: ["pill-muted", t("backfill.stateStopping")], paused: ["pill-warn", t("backfill.statePaused")], failed: ["pill-err", t("backfill.stateFailed")], done: ["pill-ok", t("backfill.stateDone")], stopped: ["pill-muted", t("backfill.stateStopped")] };

function countsHtml(progress) {
  return `<div class="sum-counts"><span class="sum-big" title="${esc(t("backfill.processedTitle"))}">${num(Math.min(progress.done, progress.total))} / ${num(progress.total)}</span><span>${t("backfill.processed")}</span><span class="pill pill-ok">${t("backfill.imported", { count: num(progress.imported) })}</span><span class="pill pill-muted" title="${esc(t("backfill.existingTitle"))}">${t("backfill.existing", { count: num(progress.existing) })}</span><span class="pill pill-muted" title="${esc(t("backfill.emptyTitle"))}">${t("backfill.empty", { count: num(progress.empty) })}</span><span class="pill ${progress.failed ? "pill-err" : "pill-muted"}">${t("backfill.failed", { count: num(progress.failed) })}</span></div>`;
}

function profileProgressHtml(progress, labels) {
  const rows = progress.profileIds.map((id) => {
    const row = progress.perProfile[id];
    return row ? `<li><span class="bf-prof-name">${esc(labels.get(id) ?? id)}</span><span class="muted">${num(Math.min(row.done, row.total))} / ${num(row.total)}</span></li>` : "";
  });
  return rows.length > 1 ? `<ul class="bf-profiles">${rows.join("")}</ul>` : "";
}

function progressCardHtml(progress, labels, hasNoAi) {
  const [cls, text] = STATE_PILL[progress.state] ?? STATE_PILL.running;
  const { total } = progress.retry ?? progress;
  const done = Math.min((progress.retry ?? progress).done, total);
  const pct = total ? Math.round((done / total) * 100) : 0;
  const active = ACTIVE.has(progress.state);
  const bar = `<div class="progress-track" role="progressbar" aria-label="${esc(t("backfill.progressAria"))}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><div class="progress-fill ${active && !total ? "progress-indeterminate" : ""}" style="width:${pct}%;"></div></div>`;
  const eta = progress.etaAt ? t("backfill.etaAround", { time: new Date(progress.etaAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: false }) }) : "";
  const elapsed = progress.startedAt ? fmtDuration((progress.finishedAt ? Date.parse(progress.finishedAt) : Date.now()) - Date.parse(progress.startedAt)) : "";
  const failures = progress.failures.length ? failureGroupHtml({ key: "bf", count: progress.failed || progress.failures.length, items: progress.failures, isPath: true, retry: { attr: 'data-bf="retry"', disabled: active } }) : "";
  const retrying = progress.retry ? `<div class="muted">${t("backfill.retrying", { done: num(Math.min(progress.retry.done, progress.retry.total)), total: num(progress.retry.total) })}</div>` : "";
  const resume = progress.state === "stopped" ? `<div class="muted">${t("backfill.stoppedNote")}</div>` : "";
  return `
    <div class="card sum-card" ${active ? 'aria-busy="true"' : ""}>
      <div class="card-header"><span class="card-title">${t("backfill.title")}</span><span class="pill ${cls}">${text}</span></div>
      ${bar}
      ${countsHtml(progress)}
      ${retrying}
      ${progress.skippedLines ? `<div class="muted">${t("backfill.skippedLines", { count: num(progress.skippedLines) })}</div>` : ""}
      ${progress.message ? `<div class="sum-banner" role="status">${esc(progress.message)}</div>` : ""}
      ${active && progress.current ? `<div class="muted bf-current">${t("backfill.currentPrefix")} <span class="mono">[${esc(progress.current.tool)}]</span> ${esc(progress.current.title)}</div>` : ""}
      ${profileProgressHtml(progress, labels)}
      <div class="muted">${[elapsed ? t("backfill.elapsed", { duration: elapsed }) : "", eta, progress.finishedAt ? t("backfill.finishedAt", { time: fmtTime(progress.finishedAt) }) : ""].filter(Boolean).join(" · ")}</div>
      ${active ? `<div class="muted">${t(hasNoAi ? "backfill.keepsGoingNoAi" : "backfill.keepsGoing")}</div><div class="row"><button class="btn btn-sm" type="button" data-bf="stop" ${progress.state === "stopping" ? "disabled" : ""}>${icon("stop", { size: 14 })}<span>${t("backfill.stopImport")}</span></button></div>` : resume}
      ${failures}
    </div>`;
}

/** Renders into `host`. Stops itself when `host` is detached or `signal` aborts. */
export async function mountBackfill(host, { signal, variant = "manage", isTitleShown = true } = {}) {
  const state = { variant, isTitleShown, hasNoAi: false, preview: null, progress: null, selected: new Set(), range: { mode: "all", from: "", to: "" }, labels: new Map(), later: false, isOffTimeIncluded: true };
  state.hasNoAi = await isAiMissing(signal);
  let pollTimer = null;
  let previewTimer = null;
  let sawActive = false;

  const alive = () => host.isConnected && !signal?.aborted;
  const isActive = () => ACTIVE.has(state.progress?.state);

  function render() {
    if (!alive()) return;
    if (state.later) {
      host.innerHTML = `<div class="muted bf-later">${t("backfill.laterNote")} <button class="btn btn-ghost btn-xs" type="button" data-bf="again">${t("backfill.viewNow")}</button></div>`;
      return;
    }
    const progress = state.progress;
    const showCard = progress && progress.state !== "idle" && progress.startedAt;
    host.innerHTML = `${showCard ? progressCardHtml(progress, state.labels, state.hasNoAi) : ""}${isActive() ? "" : selectionHtml(state, false)}`;
  }

  function query() {
    const params = new URLSearchParams();
    for (const id of state.selected) params.append("profile", id);
    if (state.range.mode === "custom") {
      if (state.range.from) params.set("from", state.range.from);
      if (state.range.to) params.set("to", state.range.to);
    }
    return params.toString();
  }

  async function loadPreview() {
    try {
      state.preview = await apiFetch(`/api/backfill/preview${query() ? `?${query()}` : ""}`, { signal });
      for (const profile of state.preview.profiles) state.labels.set(profile.id, profile.label);
    } catch (error) {
      if (alive()) showToast(error.message, "err");
      return;
    }
    render();
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => void loadPreview(), PREVIEW_DELAY_MS);
  }

  async function poll() {
    if (!alive()) return stopPolling();
    try {
      state.progress = await apiFetch("/api/backfill/progress", { signal });
    } catch {
      // A missed read is retried on the next tick.
      return;
    }
    if (isActive()) sawActive = true;
    else {
      stopPolling();
      if (sawActive && variant === "manage") return void renderCurrentView();
    }
    render();
  }

  function startPolling() {
    if (!pollTimer) pollTimer = setInterval(() => void poll(), POLL_MS);
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  bindFailureGroups(host);
  // A refresh mounts the same element again: the signal drops the earlier render's listeners
  host.addEventListener("click", async (event) => {
    const act = event.target.closest("[data-bf]")?.dataset.bf;
    if (act === "start") {
      const from = state.range.mode === "custom" ? state.range.from || null : null;
      const to = state.range.mode === "custom" ? state.range.to || null : null;
      try {
        state.progress = await apiFetch("/api/backfill/start", { method: "POST", body: JSON.stringify({ profileIds: [...state.selected], from, to, isOffTimeSkipped: !state.isOffTimeIncluded }) });
      } catch (error) {
        showToast(error.message, "err");
        return;
      }
      sawActive = true;
      render();
      startPolling();
    } else if (act === "retry") {
      try {
        state.progress = await apiFetch("/api/backfill/retry", { method: "POST", body: "{}" });
      } catch (error) {
        showToast(error.message, "err");
        return;
      }
      sawActive = true;
      render();
      startPolling();
    } else if (act === "stop") {
      try {
        state.progress = await apiFetch("/api/backfill/stop", { method: "POST", body: "{}" });
        render();
      } catch (error) {
        showToast(error.message, "err");
      }
    } else if (act === "settings") {
      void navigateTo("settings", { focusId: "set-sec-store" });
    } else if (act === "later") {
      state.later = true;
      render();
    } else if (act === "again") {
      state.later = false;
      render();
    }
  }, { signal });

  host.addEventListener("change", (event) => {
    const target = event.target;
    if (target.matches("[data-profile]")) {
      if (target.checked) state.selected.add(target.dataset.profile);
      else state.selected.delete(target.dataset.profile);
      schedulePreview();
    } else if (target.id === "bf-off-time") {
      state.isOffTimeIncluded = target.checked;
    } else if (target.name === "bf-range") {
      state.range.mode = target.value;
      render();
      schedulePreview();
    } else if (target.id === "bf-from" || target.id === "bf-to") {
      state.range[target.id === "bf-from" ? "from" : "to"] = target.value;
      if (state.range.from && state.range.to && state.range.from > state.range.to) showToast(t("backfill.startAfterEnd"), "err");
      else schedulePreview();
    }
  }, { signal });

  host.innerHTML = selectionHtml(state, true);
  try {
    state.progress = await apiFetch("/api/backfill/progress", { signal });
  } catch (error) {
    // Preview and the start button still work without progress state.
    if (alive()) showToast(error.message, "err");
  }
  if (isActive()) {
    sawActive = true;
    render();
    startPolling();
  }
  try {
    state.preview = await apiFetch("/api/backfill/preview", { signal });
  } catch (error) {
    if (alive()) host.innerHTML = sectionHtml({ title: t("backfill.title") }, [rowHtml({ label: t("backfill.listFailed"), help: error.message })]);
    return;
  }
  // Nothing is checked at the start: importing past conversations is the user's own choice
  for (const profile of state.preview.profiles) state.labels.set(profile.id, profile.label);
  render();
}
