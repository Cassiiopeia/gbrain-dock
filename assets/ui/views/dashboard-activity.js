// Dashboard activity: shows long-running work (conversation import, document indexing, embedding, session summaries, updates, queue) in one list.
// Only running or waiting work and recently finished or failed work is listed; the whole area is hidden when there is nothing.

import { apiFetch, closeModal, esc, fmtUptime, navigateTo, openModal, showToast } from "../core.js";
import { icon } from "../icons.js";
import { LOCALE, t } from "../i18n.js";

const FAST_MS = 3_000;
const IDLE_MS = 30_000;
const STATE_PILL = {
  queued: ["pill-muted", t("dashboardActivity.stateQueued")],
  done: ["pill-ok", t("dashboardActivity.stateDone")],
  failed: ["pill-err", t("dashboardActivity.stateFailed")],
};

const clock = (iso) => new Date(iso).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: false });
const count = (value) => value.toLocaleString(LOCALE);

const hasTotal = (item) => item.total > 0 && item.done !== null;

function progressHtml(item) {
  const known = hasTotal(item);
  if (item.state === "running" && !known) return `<div class="progress-track" role="progressbar" aria-label="${esc(item.label)}" aria-busy="true"><div class="progress-fill progress-indeterminate"></div></div>`;
  const pct = known ? Math.min(100, Math.round((item.done / item.total) * 100)) : item.state === "done" ? 100 : 0;
  const bar = `<div class="progress-track" role="progressbar" aria-label="${esc(item.label)}" aria-valuemin="0" aria-valuemax="${known ? item.total : 100}" aria-valuenow="${known ? item.done : pct}"><div class="progress-fill" style="width:${pct}%;"></div></div>`;
  return known ? `${bar}<span class="activity-count">${count(item.done)} / ${count(item.total)}${item.unit ? esc(item.unit) : ""}</span>` : bar;
}

function metaText(item, now) {
  const started = item.startedAt ? Date.parse(item.startedAt) : NaN;
  if (item.state === "running") {
    const parts = [];
    if (Number.isFinite(started)) parts.push(t("dashboardActivity.elapsed", { time: fmtUptime(Math.max(1, Math.round((now - started) / 1000))) }));
    if (item.etaAt) parts.push(t("dashboardActivity.etaAt", { time: clock(item.etaAt) }));
    return parts.join(" · ");
  }
  return item.finishedAt && item.state !== "queued" ? clock(item.finishedAt) : "";
}

/** What decides the shape of a row; a row whose signature is unchanged only gets new numbers, so a click is never lost to a redraw. */
const signature = (item) => JSON.stringify([item.state, item.label, item.detail, item.canStop, item.view, item.unit, hasTotal(item)]);

function rowHtml(item, now) {
  const pill = STATE_PILL[item.state];
  const meta = metaText(item, now);
  const stop = item.canStop ? `<button class="btn btn-icon btn-xs" type="button" data-activity-stop="${esc(item.id)}" data-label="${esc(item.label)}" aria-label="${esc(t("dashboardActivity.stopAria", { label: item.label }))}" title="${esc(t("dashboardActivity.stop"))}">${icon("stop", { size: 15 })}</button>` : "";
  const open = item.view ? `<button class="btn btn-icon btn-xs" type="button" data-activity-open="${esc(item.view)}" aria-label="${esc(t("dashboardActivity.openAria", { label: item.label }))}" title="${esc(t("dashboardActivity.open"))}">${icon("arrowRight", { size: 15 })}</button>` : "";
  return `
    <li class="activity-row activity-${esc(item.state)}" data-activity="${esc(item.id)}" data-sig="${esc(signature(item))}">
      <div class="activity-main">
        <div class="activity-head"><span class="activity-label">${esc(item.label)}</span>${pill ? `<span class="pill ${pill[0]}">${pill[1]}</span>` : ""}</div>
        ${item.detail ? `<span class="activity-detail muted" title="${esc(item.detail)}">${esc(item.detail)}</span>` : ""}
      </div>
      <div class="activity-progress">${progressHtml(item)}</div>
      <span class="activity-meta muted">${esc(meta)}</span>
      <span class="activity-actions">${stop}${open}</span>
    </li>`;
}

function sectionHtml(items, now) {
  return `
    <section class="card activity-card" aria-label="${esc(t("dashboardActivity.title"))}">
      <div class="card-title">${t("dashboardActivity.title")}</div>
      <ul class="activity-list" data-ids="${esc(items.map((item) => item.id).join("|"))}">${items.map((item) => rowHtml(item, now)).join("")}</ul>
    </section>`;
}

/** Draws the list: the same rows in the same order are updated in place (numbers only), anything else is drawn again. */
function paint(slot, items, now) {
  if (!items.length) {
    slot.innerHTML = "";
    return;
  }
  const list = slot.querySelector(".activity-list");
  if (!list || list.dataset.ids !== items.map((item) => item.id).join("|")) {
    slot.innerHTML = sectionHtml(items, now);
    return;
  }
  items.forEach((item, index) => {
    const row = list.children[index];
    if (row.dataset.sig !== signature(item)) {
      row.outerHTML = rowHtml(item, now);
      return;
    }
    row.querySelector(".activity-progress").innerHTML = progressHtml(item);
    row.querySelector(".activity-meta").textContent = metaText(item, now);
  });
}

function confirmStop(label, onConfirm) {
  openModal({
    title: t("dashboardActivity.stopConfirmTitle"),
    bodyHtml: `<p><strong>${esc(label)}</strong></p><p>${t("dashboardActivity.stopConfirmBody")}</p>`,
    footerButtons: [
      { label: t("dashboardActivity.keepGoing"), onClick: () => closeModal() },
      { label: t("dashboardActivity.stop"), cls: "btn-danger", onClick: () => (closeModal(), onConfirm()) },
    ],
  });
}

/** Only one refresh loop exists at a time, so redrawing the same view never stacks loops. */
let stopLoop = () => {};

/** Draws the activity list inside `slot` and re-reads it every 3 s while work is running, every 30 s otherwise. Nothing is read while the window is hidden. */
export function mountActivity(slot, signal) {
  stopLoop();
  if (!slot) return;
  let timer = null;
  let isStopped = false;
  let latestRequest = 0;

  const tick = async () => {
    clearTimeout(timer);
    if (isStopped || signal.aborted || !slot.isConnected) return;
    const request = ++latestRequest;
    let isRunning = false;
    if (!document.hidden) {
      try {
        const { items } = await apiFetch("/api/activity", { signal });
        // A later request exists, so this answer is stale.
        if (request !== latestRequest || isStopped || signal.aborted || !slot.isConnected) return;
        paint(slot, items, Date.now());
        isRunning = items.some((item) => item.state === "running");
      } catch (error) {
        if (error.name === "AbortError") return;
        // On a read failure keep the last drawn state and retry next cycle.
      }
    }
    timer = setTimeout(tick, isRunning ? FAST_MS : IDLE_MS);
  };

  const onVisible = () => {
    if (!document.hidden) void tick();
  };
  const onClick = (event) => {
    const stop = event.target.closest("[data-activity-stop]");
    if (stop) {
      confirmStop(stop.dataset.label, async () => {
        try {
          const result = await apiFetch("/api/activity/stop", { method: "POST", body: JSON.stringify({ id: stop.dataset.activityStop }) });
          showToast(result.stopped ? t("dashboardActivity.stopping") : t("dashboardActivity.alreadyFinished"));
        } catch (error) {
          showToast(error.message, "err");
        }
        void tick();
      });
      return;
    }
    const open = event.target.closest("[data-activity-open]");
    if (open) void navigateTo(open.dataset.activityOpen);
  };

  slot.addEventListener("click", onClick);
  document.addEventListener("visibilitychange", onVisible);
  stopLoop = () => {
    isStopped = true;
    clearTimeout(timer);
    slot.removeEventListener("click", onClick);
    document.removeEventListener("visibilitychange", onVisible);
  };
  void tick();
}
