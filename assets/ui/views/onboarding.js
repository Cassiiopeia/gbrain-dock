// Onboarding: the user picks the LLM (provider, model, key or none). Opening the view checks real system state
// immediately; if everything is already installed it shows "Setup complete", if anything is missing with the LLM set up it
// starts the automatic install flow without extra clicks, and saving the LLM choice starts the flow automatically.

import { apiFetch, copyText, esc, showToast, withBusy } from "../core.js";
import { bindLlmCard, llmCardHtml } from "./llm.js";
import { SEMANTIC_OFF_TEXT, flowStepsHtml, pollFlow, progressBarHtml } from "./flow.js";
import { t } from "../i18n.js";
import { bindLanguagePicker, languagePickerHtml } from "./language.js";

let stopPolling = () => {};
/** Failed steps whose manual text is unfolded (kept across re-renders of the flow card). */
const manualOpen = new Set();
let lastFlow = null;
/** The folder the done screen points at (the <home>\gbrain default, else the first plain folder); undefined until loaded. */
let docsFolder;

/** Steps gbrain works without (keyword search only); the engine marks them optional too. */
const OPTIONAL_STEPS = new Set(["ollama", "ollama-model"]);

/** Maps live health-check items onto an idle/needs_api_key flow so already-installed steps never show as pending. */
function mergeHealthIntoFlow(flow, health) {
  if (!health?.items?.length) return flow;
  const byId = new Map(health.items.map((item) => [item.id, item]));
  const serveOk = byId.get("serve")?.ok === true;
  const gbrainOk = byId.get("gbrain-install")?.ok === true;
  const steps = flow.steps.map((step) => {
    if (step.id === "check") {
      return { ...step, status: "done", detail: health.ok ? t("onboarding.01") : t("onboarding.02") };
    }
    if (step.id === "ports") {
      const ok = serveOk || gbrainOk;
      return { ...step, status: ok ? "done" : "pending", detail: ok ? t("onboarding.03") : "" };
    }
    const item = byId.get(step.id);
    if (!item) return step;
    if (!item.ok && OPTIONAL_STEPS.has(step.id)) return { ...step, status: "failed", optional: true, detail: item.detail };
    return { ...step, status: item.ok ? "done" : "pending", detail: item.detail };
  });
  const hasKey = flow.status !== "needs_api_key";
  const requiredOk = health.items.every((item) => item.ok || OPTIONAL_STEPS.has(item.id));
  const allOk = health.ok && hasKey;
  const isPartial = !allOk && requiredOk && hasKey;
  const doneCount = steps.filter((step) => step.status === "done" || step.status === "skipped").length;
  return {
    ...flow,
    status: allOk ? "done" : isPartial ? "partial" : flow.status,
    pct: allOk || isPartial ? 100 : Math.round((doneCount / steps.length) * 100),
    steps,
  };
}

function flowHeaderHtml(flow) {
  if (flow.status === "needs_api_key") {
    return `<div class="muted">${t("onboarding.04")}</div>`;
  }
  if (flow.status === "idle") {
    return `<div class="muted">${t("onboarding.05")}</div>`;
  }
  if (flow.status === "done") {
    return `
      <div class="between flow-done">
        <div><strong>${t("onboarding.06")}</strong><div class="muted">${t("onboarding.07")}</div></div>
        <button class="btn btn-primary" type="button" data-flow-action="dashboard">${t("onboarding.08")}</button>
      </div>
      ${docsFolderNoteHtml()}`;
  }
  if (flow.status === "partial") {
    return `
      <div class="between flow-done">
        <div><strong>${t("onboarding.09")}</strong><div class="muted">${t("onboarding.10", { SEMANTIC_OFF_TEXT })}</div></div>
        <button class="btn btn-primary" type="button" data-flow-action="dashboard">${t("onboarding.08")}</button>
      </div>
      ${docsFolderNoteHtml()}`;
  }
  if (flow.status === "failed") {
    const failed = flow.steps.find((step) => step.id === flow.failedStep);
    return `<div class="flow-failed-note">${t("onboarding.11")} <strong>${esc(failed?.label ?? t("onboarding.29"))}</strong>${t("onboarding.12")}</div>`;
  }
  return `<div class="muted">${t("onboarding.13")}</div>`;
}

function docsFolderNoteHtml() {
  if (!docsFolder) return "";
  return `
      <div class="between" style="margin-top:12px;">
        <div><strong>${t("onboarding.14")}</strong><div class="muted mono">${esc(docsFolder)}</div></div>
        <button class="btn btn-sm" type="button" data-flow-action="open-docs">${t("onboarding.15")}</button>
      </div>`;
}

async function loadDocsFolder() {
  try {
    const folders = await apiFetch("/api/folders");
    const pick = folders.find((folder) => folder.isDefault && !folder.wildcard) ?? folders.find((folder) => !folder.wildcard);
    docsFolder = pick?.path ?? null;
  } catch {
    // The done screen still works without the folder note.
    docsFolder = null;
  }
}

async function openDocsFolder() {
  try {
    await apiFetch("/api/folders/open", { method: "POST", body: JSON.stringify({ path: docsFolder }) });
  } catch (error) {
    // Event handlers have no caller to report to: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}

function flowCardInnerHtml(flow) {
  const isRunning = flow.status === "running";
  const showBar = flow.status !== "needs_api_key" && flow.status !== "idle";
  return `
    <div class="card-header">
      <div class="row">
        <span class="card-title">${t("onboarding.16")}</span>
        ${showBar ? `<span class="muted">${flow.pct}%</span>` : ""}
      </div>
      <div class="row">
        <button class="btn btn-sm" type="button" data-flow-action="recheck" ${isRunning ? "disabled" : ""}>${t("onboarding.17")}</button>
        ${flow.status === "failed" ? `<button class="btn btn-sm" type="button" data-flow-action="repair">${t("onboarding.30")}</button>` : ""}
      </div>
    </div>
    ${flowHeaderHtml(flow)}
    ${showBar ? `<div style="margin-top:12px;">${progressBarHtml(flow.pct)}</div>` : ""}
    ${flowStepsHtml(flow, { actions: true, manualOpen })}`;
}

function autostartNoticeHtml(onboarding) {
  const state = onboarding.autoStart ? t("onboarding.18") : t("onboarding.19");
  const howTo = onboarding.autoStart
    ? t("onboarding.20")
    : t("onboarding.21");
  return `
    <div class="card">
      <div class="between">
        <div>
          <div><strong>${t("onboarding.22")}${state}</strong></div>
          <div class="muted">${howTo}</div>
        </div>
        <div class="row">
          <span class="pill ${onboarding.autoStart ? "pill-ok" : "pill-muted"}">${state}</span>
          <button class="btn btn-sm" type="button" data-go-settings>${t("onboarding.23")}</button>
        </div>
      </div>
    </div>`;
}

function showFlow(card, flow) {
  lastFlow = flow;
  card.innerHTML = flowCardInnerHtml(flow);
  const isFinished = flow.status === "done" || flow.status === "partial";
  if (isFinished && docsFolder === undefined) {
    docsFolder = null;
    void loadDocsFolder().then(() => {
      if (card.isConnected && (lastFlow?.status === "done" || lastFlow?.status === "partial") && docsFolder) card.innerHTML = flowCardInnerHtml(lastFlow);
    });
  }
}

function watchFlow(card) {
  stopPolling();
  stopPolling = pollFlow(
    (flow) => {
      showFlow(card, flow);
      if (flow.status === "done") showToast(t("onboarding.24"));
      else if (flow.status === "partial") showToast(`${t("onboarding.25")}${SEMANTIC_OFF_TEXT}`);
      else if (flow.status === "failed") showToast(t("onboarding.26"), "err");
    },
    () => card.isConnected,
  );
}

async function startFlow(card, from) {
  try {
    if (from) manualOpen.delete(from);
    const flow = await apiFetch("/api/onboarding/flow", { method: "POST", body: JSON.stringify(from ? { from } : {}) });
    showFlow(card, flow);
    if (flow.status === "needs_api_key") showToast(t("onboarding.27"), "err");
    else watchFlow(card);
  } catch (error) {
    // already_running: the flow started elsewhere (tray, repair); follow it instead of failing.
    if (error.code === "already_running") return watchFlow(card);
    showToast(error.message, "err");
  }
}

async function copyManual(stepId) {
  const step = lastFlow?.steps.find((candidate) => candidate.id === stepId);
  if (!step) return;
  try {
    await copyText(step.manual);
    showToast(t("onboarding.28"));
  } catch (error) {
    showToast(error.message, "err");
  }
}

function bindFlowCard(root, card) {
  card.addEventListener("click", (event) => {
    const button = event.target.closest("[data-flow-action]");
    if (!button) return;
    const stepId = button.dataset.step;
    const action = button.dataset.flowAction;
    if (action === "repair") void withBusy(button, () => startFlow(card));
    else if (action === "retry") void withBusy(button, () => startFlow(card, stepId));
    else if (action === "recheck") void withBusy(button, () => renderOnboarding(root));
    else if (action === "copy-manual") void copyManual(stepId);
    else if (action === "open-docs") void withBusy(button, openDocsFolder);
    else if (action === "dashboard") document.querySelector('.nav-item[data-view="dashboard"]')?.click();
    else if (action === "manual") {
      if (manualOpen.has(stepId)) manualOpen.delete(stepId);
      else manualOpen.add(stepId);
      if (lastFlow) showFlow(card, lastFlow);
    }
  });
}

async function checkHealthSafely() {
  try {
    return await apiFetch("/api/health/check", { method: "POST", body: "{}" });
  } catch {
    // Engines without /health/check fall back to raw flow state.
    return null;
  }
}

export async function renderOnboarding(root, { skipAutoStart = false } = {}) {
  stopPolling();
  docsFolder = undefined;
  const [onboarding, rawFlow, llm] = await Promise.all([apiFetch("/api/onboarding"), apiFetch("/api/onboarding/flow"), apiFetch("/api/llm")]);
  const isInitial = rawFlow.status === "idle" || rawFlow.status === "needs_api_key";
  const health = isInitial ? await checkHealthSafely() : null;
  const flow = isInitial && health ? mergeHealthIntoFlow(rawFlow, health) : rawFlow;

  root.innerHTML = `
    <div class="card row" style="justify-content:space-between;align-items:center;"><span class="muted">${t("language.hint")}</span>${languagePickerHtml()}</div>
    ${llmCardHtml(llm, t("onboarding.31"), { submitLabel: llm.provider ? t("onboarding.32") : t("onboarding.33") })}
    <div id="flow-card" class="card"></div>
    ${autostartNoticeHtml(onboarding)}
  `;

  const card = document.getElementById("flow-card");
  showFlow(card, flow);
  bindFlowCard(root, card);
  bindLanguagePicker();
  // Saving the LLM choice starts the automatic install flow immediately without requiring another click.
  bindLlmCard({
    onSaved: async () => {
      await renderOnboarding(root, { skipAutoStart: true });
      await startFlow(document.getElementById("flow-card"));
    },
  });
  root.querySelector("[data-go-settings]")?.addEventListener("click", () => {
    document.querySelector('.nav-item[data-view="settings"]')?.click();
  });
  if (flow.status === "running") {
    watchFlow(card);
  } else if (!skipAutoStart && flow.status === "idle" && health && !health.ok) {
    void startFlow(card);
  }
}
