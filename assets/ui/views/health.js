// Dashboard "Health" card: the engine's health watch (refreshed every 30 seconds while the card is on screen),
// a check-now button, and Install/repair, whose install flow progress is polled into the same card.

import { UNAVAILABLE_TEXT, apiFetch, esc, fmtTime, renderCurrentView, showToast, withBusy } from "../core.js";
import { SEMANTIC_OFF_TEXT, STEP_META, currentStepText, pollFlow, progressBarHtml } from "./flow.js";
import { t } from "../i18n.js";

const HEALTH_REFRESH_MS = 30_000;

let refreshTimer = null;
let stopFlowPoll = () => {};

/** Placeholder the dashboard renders; mountHealthCard fills it. */
export function healthCardHtml() {
  return `<div id="health-card" class="card"><div class="card-title">${t("health.01")}</div><div class="muted" style="margin-top:6px;">${t("health.02")}</div></div>`;
}

function itemRowHtml(item) {
  return `
    <li class="health-item ${item.ok ? "health-ok" : "health-bad"}">
      <span class="flow-icon" aria-hidden="true">${item.ok ? "✓" : "✗"}</span>
      <strong>${esc(item.label)}</strong>
      <span class="${item.ok ? "muted" : ""} flow-detail" title="${esc(item.detail)}">${esc(item.detail)}</span>
    </li>`;
}

function flowSectionHtml(flow) {
  if (!flow || flow.status === "idle" || flow.status === "needs_api_key") return "";
  if (flow.status === "running") {
    return `
      <div class="health-flow">
        <div class="between"><strong>${flow.trigger === "repair" ? t("health.13") : t("health.14")}</strong><span class="muted">${flow.pct}%</span></div>
        ${progressBarHtml(flow.pct)}
        <div class="muted">${esc(currentStepText(flow))}</div>
      </div>`;
  }
  if (flow.status === "failed") {
    const step = flow.steps.find((candidate) => candidate.id === flow.failedStep);
    return `
      <div class="health-flow health-bad">
        <div class="between">
          <strong>${STEP_META.failed.icon} ${t("health.03")}${esc(step?.label ?? "-")}</strong>
          <button class="btn btn-sm" type="button" data-health-action="onboarding">${t("health.04")}</button>
        </div>
        <div>${esc(step?.detail ?? "")}</div>
      </div>`;
  }
  return "";
}

function cardInnerHtml(health, flow) {
  const bad = health.items.filter((item) => !item.ok);
  const isRunning = flow?.status === "running";
  return `
    <div class="card-header">
      <div>
        <span class="card-title">${t("health.01")}</span>
        <span class="pill ${bad.length ? "pill-err" : "pill-ok"}" style="margin-left:8px;">${bad.length ? `${bad.length}${t("health.15")}` : t("health.16")}</span>
        <div class="muted" style="margin-top:4px;">${t("health.05")}${esc(fmtTime(health.checkedAt))}${health.lastRepairAt ? ` ${t("health.17")}${esc(fmtTime(health.lastRepairAt))}` : ""}</div>
      </div>
      <div class="row">
        <button class="btn btn-sm" type="button" data-health-action="check">${t("health.06")}</button>
        <button class="btn ${bad.length ? "btn-primary" : ""} btn-sm" type="button" data-health-action="repair" ${isRunning ? "disabled" : ""}>${t("health.07")}</button>
      </div>
    </div>
    ${health.repairHeld ? `<div class="health-held">${esc(health.repairHeld)}</div>` : ""}
    ${flowSectionHtml(flow)}
    ${health.items.length ? `<ul class="health-items">${health.items.map(itemRowHtml).join("")}</ul>` : `<div class="muted">${t("health.18")}</div>`}`;
}

function clearTimers() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
  stopFlowPoll();
}

async function loadInto(card, { check = false } = {}) {
  const [health, flow] = await Promise.all([apiFetch(check ? "/api/health/check" : "/api/health", check ? { method: "POST", body: "{}" } : {}), apiFetch("/api/onboarding/flow")]);
  if (!card.isConnected) return null;
  card.innerHTML = cardInnerHtml(health, flow);
  return { health, flow };
}

function followFlow(card) {
  stopFlowPoll();
  stopFlowPoll = pollFlow(
    async (flow) => {
      if (flow.status === "running") {
        const section = card.querySelector(".health-flow");
        if (section) section.outerHTML = flowSectionHtml(flow);
        else void loadInto(card);
        return;
      }
      if (flow.status === "partial") showToast(`${t("health.08")}${SEMANTIC_OFF_TEXT}`);
      else showToast(flow.status === "done" ? t("health.09") : t("health.10"), flow.status === "done" ? "ok" : "err");
      await renderCurrentView().catch((error) => showToast(error.message, "err"));
    },
    () => card.isConnected,
  );
}

async function runAction(card, action, button) {
  if (action === "onboarding") {
    document.querySelector('.nav-item[data-view="onboarding"]')?.click();
    return;
  }
  await withBusy(button, async () => {
    try {
      if (action === "check") {
        await loadInto(card, { check: true });
        showToast(t("health.11"));
        return;
      }
      await apiFetch("/api/health/repair", { method: "POST", body: "{}" });
      showToast(t("health.12"));
      await loadInto(card);
      followFlow(card);
    } catch (error) {
      // already_running: a flow is going already (onboarding or automatic repair); show its progress here.
      if (error.code === "already_running") return followFlow(card);
      showToast(error.message, "err");
    }
  });
}

/** Fills the placeholder and keeps it fresh until the card leaves the page. */
export async function mountHealthCard() {
  clearTimers();
  const card = document.getElementById("health-card");
  if (!card) return;
  card.addEventListener("click", (event) => {
    const button = event.target.closest("[data-health-action]");
    if (button) void runAction(card, button.dataset.healthAction, button);
  });
  try {
    const loaded = await loadInto(card);
    if (loaded?.flow.status === "running") followFlow(card);
  } catch (error) {
    // The dashboard still renders without the watch (an engine without the install flow answers not_available).
    const text = error.code === "not_available" ? UNAVAILABLE_TEXT : error.message;
    card.innerHTML = `<div class="card-title">${t("health.01")}</div><div class="muted" style="margin-top:6px;">${esc(text)}</div>`;
    return;
  }
  refreshTimer = setInterval(() => {
    if (!card.isConnected) return clearTimers();
    loadInto(card).catch(() => {
      // A failed refresh keeps the last result on screen; the next tick tries again.
    });
  }, HEALTH_REFRESH_MS);
}
