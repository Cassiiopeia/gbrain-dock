// Onboarding: the user only enters the model provider key. Opening the view checks real system state immediately;
// if everything is already installed it shows "installed", if anything is missing with a key stored it starts
// the automatic install flow without extra clicks, and saving a key starts the flow automatically.

import { apiFetch, beginFirstRun, copyText, esc, firstRunStep, navigateTo, productName, showToast, syncOnboardingNav, updateTopStatus, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { bindLlmCard, llmCardHtml } from "./llm.js";
import { bindLanguagePicker, languagePickerHtml } from "./language.js";
import { discoverPromptHtml, goDiscover } from "./folders-discover.js";
import { SEMANTIC_OFF_TEXT, flowStepsHtml, pollFlow, progressBarHtml } from "./flow.js";
import { maintenanceSentence, readMaintenance } from "./maintenance-state.js";
import { setupState } from "./dashboard-state.js";
import { mountFinish, stepDotsHtml } from "./first-run.js";
import { mountInstallPanel } from "./install-panel.js";
import { skelBody } from "../loader.js";

let stopPolling = () => {};
/** Failed steps whose manual text is unfolded (kept across re-renders of the flow card). */
const manualOpen = new Set();
let lastFlow = null;
/** Set while an automatic maintenance run holds the server down ({ stage, elapsedText }), so it does not look like a failed start. */
let maintenance = null;
/** The folder the done screen points at (the <home>\gbrain default, else the first plain folder); undefined until loaded. */
let docsFolder;
/** The install screen drawn while a flow runs, failed or finished; null while the plain checklist (idle) is shown. */
let panel = null;

/** Steps gbrain works without (keyword search only); the engine marks them optional too. */
const OPTIONAL_STEPS = new Set(["ollama", "ollama-model"]);

/** Maps live health-check items onto an idle flow so already-installed steps never show as pending. */
function mergeHealthIntoFlow(flow, health) {
  if (!health?.items?.length) return flow;
  const byId = new Map(health.items.map((item) => [item.id, item]));
  const serveOk = byId.get("serve")?.ok === true;
  const gbrainOk = byId.get("gbrain-install")?.ok === true;
  const steps = flow.steps.map((step) => {
    if (step.id === "check") {
      return { ...step, status: "done", detail: health.ok ? t("onboarding.allItemsOk") : t("onboarding.someItemsNeedRepair") };
    }
    if (step.id === "ports") {
      const ok = serveOk || gbrainOk;
      return { ...step, status: ok ? "done" : "pending", detail: ok ? t("onboarding.portsChecked") : "" };
    }
    const item = byId.get(step.id);
    if (!item) return step;
    if (!item.ok && OPTIONAL_STEPS.has(step.id)) return { ...step, status: "failed", optional: true, detail: item.detail };
    return { ...step, status: item.ok ? "done" : "pending", detail: item.detail };
  });
  const requiredOk = health.items.every((item) => item.ok || OPTIONAL_STEPS.has(item.id));
  const allOk = health.ok;
  const isPartial = !allOk && requiredOk;
  const doneCount = steps.filter((step) => step.status === "done" || step.status === "skipped").length;
  return {
    ...flow,
    status: allOk ? "done" : isPartial ? "partial" : flow.status,
    pct: allOk || isPartial ? 100 : Math.round((doneCount / steps.length) * 100),
    steps,
  };
}

/** During automatic maintenance a failed server start is shown as a waiting step instead of a failure. */
function withMaintenance(flow) {
  if (!maintenance) return flow;
  const steps = flow.steps.map((step) => (step.id === "serve" && step.status === "failed" ? { ...step, status: "pending", detail: t("onboarding.startsAfterMaintenance") } : step));
  return { ...flow, steps, status: flow.status === "failed" && flow.failedStep === "serve" ? "idle" : flow.status };
}

function flowHeaderHtml(flow) {
  if (maintenance) return `<div class="flow-maintenance-note" role="status"><strong>${t("onboarding.maintenanceRunning")}</strong><div>${esc(maintenanceSentence(maintenance))}</div><div class="muted">${t("onboarding.maintenanceWait")}</div></div>`;
  if (flow.status === "idle") {
    return `<div class="muted">${t("onboarding.preparingInstall")}</div>`;
  }
  if (flow.status === "done" || flow.status === "partial") {
    // During first-run setup the steps below point the way, so the dashboard button and folder note are hidden.
    const next = firstRunStep() !== null;
    const title = flow.status === "done" ? t("onboarding.installDone") : t("onboarding.doneSomeOff");
    const about = flow.status === "done"
      ? t("onboarding.allDoneAbout")
      : t("onboarding.partialAbout", { semanticOff: SEMANTIC_OFF_TEXT });
    return `
      <div class="between flow-done">
        <div><strong>${title}</strong><div class="muted">${about}</div></div>
        ${next ? "" : `<button class="btn btn-primary" type="button" data-flow-action="dashboard">${t("onboarding.toDashboard")}</button>`}
      </div>
      ${next ? "" : docsFolderNoteHtml()}`;
  }
  if (flow.status === "failed") {
    const failed = flow.steps.find((step) => step.id === flow.failedStep);
    return `<div class="flow-failed-note">${t("onboarding.installStoppedAt", { step: `<strong>${esc(failed?.label ?? t("onboarding.aStep"))}</strong>` })}</div>`;
  }
  return `<div class="muted">${t("onboarding.installing")}</div>`;
}

function docsFolderNoteHtml() {
  if (!docsFolder) return "";
  return `
      <div class="between" style="margin-top:12px;">
        <div><strong>${t("onboarding.docsIndexedHere")}</strong><div class="muted mono">${esc(docsFolder)}</div></div>
        <button class="btn btn-sm" type="button" data-flow-action="open-docs">${t("onboarding.openFolder")}</button>
      </div>
      ${discoverPromptHtml("data-flow-action")}`;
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
  const showBar = flow.status !== "idle";
  return `
    <div class="card-header">
      <div class="row">
        <span class="card-title">${t("onboarding.installStatus")}</span>
        ${showBar ? `<span class="muted">${flow.pct}%</span>` : ""}
      </div>
      <div class="row">
        <button class="btn btn-sm" type="button" data-flow-action="recheck" ${isRunning || maintenance ? "disabled" : ""} title="${maintenance ? t("onboarding.availableAfterMaintenance") : ""}">${t("onboarding.recheck")}</button>
      </div>
    </div>
    ${flowHeaderHtml(flow)}
    ${showBar ? `<div style="margin-top:12px;">${progressBarHtml(flow.pct)}</div>` : ""}
    ${flowStepsHtml(flow, { actions: true, manualOpen })}`;
}

function autostartNoticeHtml(onboarding) {
  const state = onboarding.autoStart ? t("onboarding.on") : t("onboarding.off");
  const howTo = onboarding.autoStart
    ? t("onboarding.autoStartOnHow")
    : t("onboarding.autoStartOffHow");
  return `
    <div class="card">
      <div class="between">
        <div>
          <div><strong>${t("onboarding.autoStartAtLogin", { state })}</strong></div>
          <div class="muted">${howTo}</div>
        </div>
        <div class="row">
          <span class="pill ${onboarding.autoStart ? "pill-ok" : "pill-muted"}">${state}</span>
          <button class="btn btn-sm" type="button" data-go-settings>${t("onboarding.changeInSettings")}</button>
        </div>
      </div>
    </div>`;
}

/** What the install button downloads and leaves alone, said before the press. */
function installPromptHtml() {
  return `
    <div class="between" style="margin-top:12px;">
      <div class="muted">${t("onboarding.installNote")}</div>
      <button class="btn btn-primary" type="button" data-flow-action="start">${t("onboarding.startInstall")}</button>
    </div>`;
}

/** During first-run setup draws the step dots on top, and once installed draws the remaining steps (documents, session) once. */
function paintFirstRun(flow) {
  const dots = document.getElementById("first-run-dots");
  const finish = document.getElementById("first-run-finish");
  if (!dots || !finish) return;
  const installed = flow.status === "done" || flow.status === "partial";
  const repaint = () => paintFirstRun(lastFlow ?? flow);
  if (firstRunStep() === null) {
    dots.innerHTML = "";
    finish.innerHTML = "";
    return;
  }
  dots.innerHTML = stepDotsHtml({ installed });
  // The install heading follows the step
  panel?.update(flow);
  if (installed && !finish.firstChild) mountFinish(finish, { onStep: repaint });
  else if (!installed) finish.innerHTML = "";
}

/** Running, failed or finished flows get the install screen; idle (nothing started) keeps the checklist card. */
function showPanel(card, flow) {
  const isFirstRun = firstRunStep() !== null;
  if (!panel || panel.host !== card.firstElementChild || !card.classList.contains("ip-host")) {
    card.className = "ip-host";
    card.innerHTML = "<div></div>";
    panel = { host: card.firstElementChild, update: null };
    panel.update = mountInstallPanel(panel.host, { isFirstRun });
  }
  // First run: the screen covers the window and the language and model cards wait until the install is through
  document.body.classList.toggle("install-open", isFirstRun);
  card.parentElement.classList.toggle("ip-mode", isFirstRun);
  panel.update(flow);
}

function showChecklist(card, flow) {
  panel = null;
  document.body.classList.remove("install-open");
  card.parentElement.classList.remove("ip-mode");
  card.className = "card";
  card.innerHTML = flowCardInnerHtml(flow);
}

function showFlow(card, flow) {
  const shown = withMaintenance(flow);
  lastFlow = shown;
  // The top pill must not keep saying "Setup needed" once the install is through
  if (flow.status === "done" || flow.status === "partial") void apiFetch("/api/status").then((status) => updateTopStatus(status)).catch(() => {});
  if (!maintenance) syncOnboardingNav(!setupState({ flow }).pending);
  if (shown.status === "idle" || maintenance) showChecklist(card, shown);
  else showPanel(card, shown);
  paintFirstRun(shown);
  const isFinished = flow.status === "done" || flow.status === "partial";
  if (isFinished && docsFolder === undefined) {
    docsFolder = null;
    void loadDocsFolder().then(() => {
      if (card.isConnected && !panel && (lastFlow?.status === "done" || lastFlow?.status === "partial") && docsFolder) card.innerHTML = flowCardInnerHtml(lastFlow);
    });
  }
}

function watchFlow(card) {
  stopPolling();
  stopPolling = pollFlow(
    (flow) => {
      showFlow(card, flow);
      if (flow.status === "done") showToast(t("onboarding.toastInstallDone"));
      else if (flow.status === "partial") showToast(t("onboarding.toastInstallDonePartial", { semanticOff: SEMANTIC_OFF_TEXT }));
      else if (flow.status === "failed") showToast(t("onboarding.toastStepFailed"), "err");
    },
    () => card.isConnected,
  );
}

async function startFlow(card, from) {
  try {
    if (from) manualOpen.delete(from);
    const flow = await apiFetch("/api/onboarding/flow", { method: "POST", body: JSON.stringify(from ? { from } : {}) });
    showFlow(card, flow);
    watchFlow(card);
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
    showToast(t("onboarding.toastManualCopied"));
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
    if (action === "start") void withBusy(button, () => startFlow(card));
    else if (action === "retry") void withBusy(button, () => startFlow(card, stepId));
    else if (action === "recheck") void withBusy(button, () => loadAndDraw(root));
    else if (action === "copy-manual") void copyManual(stepId);
    else if (action === "open-docs") void withBusy(button, openDocsFolder);
    else if (action === "discover") goDiscover();
    else if (action === "dashboard") void navigateTo("dashboard");
    else if (action === "manual") {
      if (manualOpen.has(stepId)) manualOpen.delete(stepId);
      else manualOpen.add(stepId);
      if (lastFlow) showFlow(card, lastFlow);
    }
  });
}

async function checkHealthSafely(signal) {
  try {
    return await apiFetch("/api/health/check", { method: "POST", body: "{}", signal });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    // Engines without /health/check fall back to raw flow state.
    return null;
  }
}

/** No key is needed: during the first steps the language model card is an optional fold-out instead of the first thing the user sees. */
function keyCardHtml(llm) {
  const card = llmCardHtml(llm, t("onboarding.keyCardTitle"), { submitLabel: t("onboarding.saveAndVerify") });
  return firstRunStep() !== null && !llm.provider ? `<details class="optional-key"><summary>${t("onboarding.optionalKeySummary")}</summary>${card}</details>` : card;
}

const FLOW_PLACEHOLDER = skelBody([90, 70, 80], { label: t("onboarding.loading"), hasTitle: true });

/**
 * Draws the view. The first-run guide appears as soon as the onboarding state is there; the install flow card follows when the
 * flow and the health check have answered (the check can take a while). `alive` turns false once the user left.
 */
async function loadAndDraw(root, { signal, alive = () => true } = {}) {
  stopPolling();
  docsFolder = undefined;
  panel = null;
  const flowRequest = apiFetch("/api/onboarding/flow", { signal });
  flowRequest.catch(() => {
    // Handled where the answer is awaited; this keeps an aborted request from being reported twice.
  });
  const [onboarding, llm] = await Promise.all([apiFetch("/api/onboarding", { signal }), apiFetch("/api/llm", { signal })]);
  if (!alive()) return;
  root.innerHTML = `
    <div id="first-run-dots"></div>
    <div id="flow-card" class="card" aria-busy="true">${FLOW_PLACEHOLDER}</div>
    <div id="first-run-finish"></div>
    <div class="ip-hide">
      <div class="card row" style="justify-content:space-between;align-items:center;"><span class="muted">${t("language.hint")}</span>${languagePickerHtml()}</div>
      ${keyCardHtml(llm)}
      ${autostartNoticeHtml(onboarding)}
    </div>
  `;
  bindLanguagePicker();
  bindLlmCard({
    onSaved: async () => {
      // Saving a model changes the model only; installing is its own button
      await loadAndDraw(root);
    },
  });
  root.querySelector("[data-go-settings]")?.addEventListener("click", () => {
    void navigateTo("settings");
  });

  const rawFlow = await flowRequest;
  paintFirstRun(rawFlow);
  const isInitial = rawFlow.status === "idle";
  const health = isInitial ? await checkHealthSafely(signal) : null;
  const card = document.getElementById("flow-card");
  if (!alive() || !card?.isConnected) return;
  const flow = isInitial && health ? mergeHealthIntoFlow(rawFlow, health) : rawFlow;
  maintenance = await readMaintenance(signal);
  card.removeAttribute("aria-busy");
  showFlow(card, flow);
  bindFlowCard(root, card);
  if (maintenance) {
    // The server comes back when maintenance ends, so redraw every 10 seconds until then.
    const timer = setTimeout(() => {
      if (card.isConnected) void loadAndDraw(root);
    }, 10_000);
    stopPolling = () => clearTimeout(timer);
  } else if (flow.status === "running") {
    watchFlow(card);
  } else if (flow.status === "idle" && health && !health.ok) {
    // Nothing is installed by opening the screen: the person presses the button
    card.insertAdjacentHTML("beforeend", installPromptHtml());
  }
}

export async function renderOnboarding(root, ctx) {
  ctx.frame(`<div class="card" aria-busy="true">${skelBody([70], { label: t("onboarding.loading"), hasTitle: true, hasRow: true })}</div><div class="card" aria-busy="true">${FLOW_PLACEHOLDER}</div>`);
  try {
    await loadAndDraw(root, { signal: ctx.signal, alive: () => ctx.alive });
  } catch (error) {
    if (!ctx.alive || error.name === "AbortError") return;
    throw error;
  }
}
