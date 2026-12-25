// Mounts the dashboard hero card, the component card grid and the install card, and refreshes the status every 30 seconds.
// Status evaluation lives in dashboard-state.js only; this file reads it and draws.

import { t } from "../i18n.js";
import { UNAVAILABLE_TEXT, apiFetch, esc, navigateTo, renderCurrentView, showToast, syncOnboardingNav, updateTopStatus, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { heroCardHtml } from "./dashboard-cards.js";
import { evaluateDashboard } from "./dashboard-state.js";
import { SEMANTIC_OFF_TEXT, pollFlow } from "./flow.js";
import { componentIcon, dashboardRowHtml, handleRowClick, rowHtml } from "./status-rows.js";
import { showFailedBody, skelBars, skelBody } from "../loader.js";

const HEALTH_REFRESH_MS = 30_000;
/** A periodic refresh that does not finish within this time is dropped and retried on the next cycle. */
const REFRESH_TIMEOUT_MS = 20_000;

let refreshTimer = null;
let stopFlowPoll = () => {};
let isFollowingFlow = false;
let isRefreshing = false;

/** Last fetched result, kept in memory so a revisit paints immediately. */
let lastSnapshot = null;
/** Read sequence: a late old response must not overwrite a newer one that is already painted. */
let loadSeq = 0;
let paintedSeq = 0;
let extrasSeq = 0;
/** Slow reads (document folders, sessions) batch: while in flight, new reads wait for the same batch. */
let extrasBatch = null;

/** Returns the skeleton placeholder HTML used in the dashboard frame. */
export function healthCardHtml() {
  return `
    <div id="health-card" aria-busy="true">
      <div class="card" style="margin-bottom:18px;">
        ${skelBody([72], { label: t("health.loading"), hasTitle: true })}
      </div>
      <div class="dash-grid">
        <div class="card">${skelBars([80], { hasTitle: true })}</div>
        <div class="card">${skelBars([80], { hasTitle: true })}</div>
        <div class="card">${skelBars([80], { hasTitle: true })}</div>
      </div>
    </div>`;
}

function onboardingBannerHtml(text) {
  return `
    <div class="onboarding-banner" role="status">
      <div class="onboarding-banner-text">
        <span class="nav-badge">${t("health.required")}</span>
        <span>${esc(text)}</span>
      </div>
      <button class="btn btn-primary btn-sm" type="button" id="dash-onboarding-resume" aria-label="${t("health.resumeSetupAria")}">${icon("arrowRight", { size: 16 })}<span>${t("health.resume")}</span></button>
    </div>`;
}

function syncDashboardOnboarding({ setup }) {
  syncOnboardingNav(!setup.pending);
  const banner = document.getElementById("dash-onboarding");
  if (!banner) return;
  if (!setup.pending) {
    banner.innerHTML = "";
    return;
  }
  banner.innerHTML = onboardingBannerHtml(setup.text);
  banner.querySelector("#dash-onboarding-resume")?.addEventListener("click", () => {
    void navigateTo("onboarding");
  });
}

function installCardHtml(extra, extraProblems) {
  if (!extra.length) return "";
  return `
    <section class="card install-card ${extraProblems ? "comp-card-warn" : ""}" aria-label="${t("health.installItemsAria")}">
      <details class="status-more install-details" ${extraProblems ? "open" : ""}>
        <summary class="install-summary">
          <span class="comp-card-head">
            <span class="comp-icon ${extraProblems ? "comp-icon-warn" : ""}" aria-hidden="true">${componentIcon("install")}</span>
            <span class="card-title">${t("health.installTitle")}</span>
          </span>
          <span class="install-summary-meta">
            <span class="pill ${extraProblems ? "pill-warn" : "pill-ok"}">${extraProblems ? t("health.needsCheck", { problems: extraProblems, total: extra.length }) : t("health.allOk", { total: extra.length })}</span>
          </span>
        </summary>
        <ul class="status-chip-list install-list">${extra.map(rowHtml).join("")}</ul>
      </details>
    </section>`;
}

function heroHtml(state, { status, health, flow }) {
  return heroCardHtml({ status, health, flow, problemNames: state.problemNames, problemRowIds: state.problemRowIds, maintenance: state.maintenance, isDatabaseOff: state.isDatabaseOff, isKeyMissing: state.setup.kind === "setup", isWaiting: state.isWaiting });
}

/** Cards under three headings; a group without cards is left out. */
function cardGroupsHtml(state) {
  const groups = [
    ["health.groupEngine", state.core.filter((row) => row.id !== "harness").map((row) => dashboardRowHtml(row))],
    ["health.groupKnowledge", state.cards.map((card) => card.html)],
    ["health.groupConnections", state.core.filter((row) => row.id === "harness").map((row) => dashboardRowHtml(row))],
  ];
  return groups
    .filter(([, cards]) => cards.length)
    .map(([key, cards]) => `<h2 class="dash-group-title">${t(key)}</h2><ul class="card dash-list" aria-label="${t(key)}">${cards.join("")}</ul>`)
    .join("");
}

function dashboardMainHtml(state, snapshot) {
  return `
    <div class="slot" id="dash-hero">${heroHtml(state, snapshot)}</div>
    ${cardGroupsHtml(state)}
    ${installCardHtml(state.extra, state.extraProblems)}`;
}

/** Evaluates and paints one snapshot. heroOnly: only the hero and banner change, e.g. install progress. */
function paint(card, snapshot, hooks, { heroOnly = false } = {}) {
  const state = evaluateDashboard(snapshot);
  if (snapshot.status) {
    updateTopStatus(snapshot.status, { maintenance: Boolean(state.maintenance) });
    if (!heroOnly) hooks.onStatus?.(snapshot.status);
  }
  card.removeAttribute("aria-busy");
  const heroSlot = heroOnly ? card.querySelector("#dash-hero") : null;
  if (heroSlot) heroSlot.innerHTML = heroHtml(state, snapshot);
  else card.innerHTML = dashboardMainHtml(state, snapshot);
  hooks.onRendered?.();
  syncDashboardOnboarding(state);
}

function clearTimers() {
  clearInterval(refreshTimer);
  refreshTimer = null;
  stopFlowPoll();
  isFollowingFlow = false;
}

async function readOptional(path, signal) {
  try {
    return { ok: true, data: await apiFetch(path, { signal }) };
  } catch (error) {
    if (error.name === "AbortError") throw error;
    return { ok: false, error: error.message };
  }
}

async function readStatus(signal) {
  try {
    return await apiFetch("/api/status", { signal });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    return null;
  }
}

/** The same read must fail this many times in a row before the screen shows an error (same rule as engine checks). */
const FAILS_BEFORE_ERROR = 2;
const failedReads = new Map();
const isReadOk = (result) => result.ok;

/** A single failed read is not shown right away: the previous good result stays until the second consecutive failure. */
function steadyRead(name, next, isGood, previous) {
  if (isGood(next)) {
    failedReads.set(name, 0);
    return next;
  }
  const fails = (failedReads.get(name) ?? 0) + 1;
  failedReads.set(name, fails);
  return previous && isGood(previous) && fails < FAILS_BEFORE_ERROR ? previous : next;
}

/** Document folder and session reads: slow when the engine is busy, so they are fetched separately without blocking the screen. */
async function readExtras() {
  const previous = lastSnapshot?.extras;
  const [foldersResult, captureResult, sessionsResult] = await Promise.all([
    readOptional("/api/folders"),
    readOptional("/api/capture?worklogs=0"),
    readOptional("/api/sessions?limit=1"),
  ]);
  return {
    foldersResult: steadyRead("folders", foldersResult, isReadOk, previous?.foldersResult),
    captureResult: steadyRead("capture", captureResult, isReadOk, previous?.captureResult),
    sessionsResult: steadyRead("sessions", sessionsResult, isReadOk, previous?.sessionsResult),
  };
}

/**
 * Reads the status and paints it. Fast reads (check, install flow, system status) are painted at once; slow reads fill in as they arrive.
 * `check`: run a check now instead of using the stored result. Late responses of an earlier read are dropped.
 */
async function loadInto(card, hooks, { check = false, signal } = {}) {
  const seq = ++loadSeq;
  extrasBatch ??= readExtras().finally(() => (extrasBatch = null));
  const batch = extrasBatch;
  const [health, flow, status, progressResult] = await Promise.all([
    apiFetch(check ? "/api/health/check" : "/api/health", check ? { method: "POST", body: "{}", signal } : { signal }),
    apiFetch("/api/onboarding/flow", { signal }),
    readStatus(signal),
    readOptional("/api/maintenance/progress", signal),
  ]);
  if (!card.isConnected) return null;
  if (seq > paintedSeq) {
    paintedSeq = seq;
    lastSnapshot = {
      health,
      flow,
      status: steadyRead("status", status, (value) => value !== null, lastSnapshot?.status),
      progressResult: steadyRead("progress", progressResult, isReadOk, lastSnapshot?.progressResult),
      extras: lastSnapshot?.extras ?? null,
    };
    paint(card, lastSnapshot, hooks);
  }
  void batch.then((extras) => {
    if (!card.isConnected || !lastSnapshot || seq < extrasSeq || lastSnapshot.extras === extras) return;
    extrasSeq = seq;
    lastSnapshot = { ...lastSnapshot, extras };
    paint(card, lastSnapshot, hooks);
  });
  return { health, flow };
}

/** While install/repair runs, only the progress is redrawn (not the whole screen). When it ends, the whole screen is reloaded. */
function followFlow(card, hooks) {
  stopFlowPoll();
  isFollowingFlow = true;
  stopFlowPoll = pollFlow(
    async (flow) => {
      if (flow.status === "running") {
        if (lastSnapshot) {
          lastSnapshot = { ...lastSnapshot, flow };
          paint(card, lastSnapshot, hooks, { heroOnly: true });
        }
        return;
      }
      isFollowingFlow = false;
      if (flow.status === "partial") showToast(t("health.repairDonePartial", { note: SEMANTIC_OFF_TEXT }));
      else showToast(flow.status === "done" ? t("health.repairDone") : t("health.repairStepFailed"), flow.status === "done" ? "ok" : "err");
      await renderCurrentView().catch((error) => showToast(error.message, "err"));
    },
    () => card.isConnected,
  );
}

async function startRepair(card, hooks, button) {
  await withBusy(button, async () => {
    try {
      const flow = await apiFetch("/api/health/repair", { method: "POST", body: "{}" });
      showToast(t("health.repairStarted"));
      if (lastSnapshot) {
        lastSnapshot = { ...lastSnapshot, flow };
        paint(card, lastSnapshot, hooks, { heroOnly: true });
      }
      followFlow(card, hooks);
    } catch (error) {
      if (error.code === "already_running") return followFlow(card, hooks);
      showToast(error.message, "err");
    }
  });
}

/** When showing the stored state first, a flow that was running is dropped since it may no longer be running. */
function cachedSnapshot() {
  return { ...lastSnapshot, flow: lastSnapshot.flow?.status === "running" ? null : lastSnapshot.flow };
}

/**
 * Fills the dashboard status card area and refreshes it periodically while the screen stays open.
 * hooks.check: when the request redraws the screen (top refresh, redraw after an action), run a check now instead of using the stored result.
 */
export async function mountHealthCard(signal, hooks = {}, attempt = 0) {
  clearTimers();
  const card = document.getElementById("health-card");
  if (!card) return;
  if (!card.dataset.mounted) {
    card.dataset.mounted = "1";
    card.addEventListener("click", (event) => {
      const navButton = event.target.closest("[data-nav-view]");
      if (navButton) return void navigateTo(navButton.dataset.navView);
      const rowButton = event.target.closest("[data-row-check], [data-row-stop], [data-row-fix], [data-row-restart]");
      const gotoButton = event.target.closest("[data-goto-row]");
      if (gotoButton) return void card.querySelector(`[data-card="${gotoButton.dataset.gotoRow}"]`)?.focus();
      if (rowButton) return void withBusy(rowButton, () => handleRowClick(rowButton));
      const repairButton = event.target.closest('[data-health-action="repair"]');
      if (repairButton) void startRepair(card, hooks, repairButton);
    });
  }
  if (lastSnapshot && card.getAttribute("aria-busy") === "true") paint(card, cachedSnapshot(), hooks);
  try {
    let loaded = await loadInto(card, hooks, { check: hooks.check === true, signal });
    // On the first visit with no check results, run one check right away.
    if (loaded && loaded.health.items.length === 0 && hooks.check !== true) loaded = await loadInto(card, hooks, { check: true, signal });
    if (loaded?.flow.status === "running") followFlow(card, hooks);
  } catch (error) {
    if (error.name === "AbortError") return;
    const text = error.code === "not_available" ? UNAVAILABLE_TEXT : error.message;
    card.removeAttribute("aria-busy");
    // Same card as every other read: Try again, and a few reloads by itself (an engine restart ends without a click)
    showFailedBody(card, { message: text }, { title: t("health.checkTitle"), signal, attempt, placeholderHtml: healthCardHtml(), load: (next) => mountHealthCard(signal, hooks, next) });
    return;
  }
  refreshTimer = setInterval(() => {
    if (!card.isConnected) return clearTimers();
    if (isRefreshing) return;
    isRefreshing = true;
    loadInto(card, hooks, { signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) })
      .then((loaded) => {
        // Also follow an install/repair started elsewhere (tray, auto repair) to the end.
        if (loaded?.flow.status === "running" && !isFollowingFlow) followFlow(card, hooks);
      })
      .catch(() => {
        // On a failed periodic refresh keep the current screen and retry on the next cycle.
      })
      .finally(() => {
        isRefreshing = false;
      });
  }, HEALTH_REFRESH_MS);
}
