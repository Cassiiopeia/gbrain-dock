// Onboarding: the user picks the LLM (provider, model, key or none). Opening the view checks real system state
// immediately; if everything is already installed it shows "설치 완료", if anything is missing with the LLM set up it
// starts the automatic install flow without extra clicks, and saving the LLM choice starts the flow automatically.

import { apiFetch, copyText, esc, showToast, withBusy } from "../core.js";
import { bindLlmCard, llmCardHtml } from "./llm.js";
import { SEMANTIC_OFF_TEXT, flowStepsHtml, pollFlow, progressBarHtml } from "./flow.js";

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
      return { ...step, status: "done", detail: health.ok ? "모든 항목 정상" : "일부 항목 설치/복구 필요" };
    }
    if (step.id === "ports") {
      const ok = serveOk || gbrainOk;
      return { ...step, status: ok ? "done" : "pending", detail: ok ? "포트 확인됨" : "" };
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
    return `<div class="muted">위에서 LLM을 고르고 저장하면 빠진 프로그램 설치와 연결이 자동으로 시작됩니다.</div>`;
  }
  if (flow.status === "idle") {
    return `<div class="muted">빠진 항목이 감지되어 자동 설치를 준비하고 있습니다…</div>`;
  }
  if (flow.status === "done") {
    return `
      <div class="between flow-done">
        <div><strong>설치 완료</strong><div class="muted">모든 단계가 완료되어 바로 사용할 수 있습니다. 열려 있는 AI 도구 세션은 다시 시작해야 gbrain이 연결됩니다.</div></div>
        <button class="btn btn-primary" type="button" data-flow-action="dashboard">대시보드로</button>
      </div>
      ${docsFolderNoteHtml()}`;
  }
  if (flow.status === "partial") {
    return `
      <div class="between flow-done">
        <div><strong>완료 (일부 기능 꺼짐)</strong><div class="muted">gbrain을 바로 사용할 수 있습니다. ${SEMANTIC_OFF_TEXT}: Ollama 또는 임베딩 모델이 준비되지 않았습니다. 해당 단계에서 [다시 시도]하거나, 상시 점검이 나중에 복구하면 의미 검색이 켜지고 밀린 문서 임베딩도 채워집니다.</div></div>
        <button class="btn btn-primary" type="button" data-flow-action="dashboard">대시보드로</button>
      </div>
      ${docsFolderNoteHtml()}`;
  }
  if (flow.status === "failed") {
    const failed = flow.steps.find((step) => step.id === flow.failedStep);
    return `<div class="flow-failed-note">설치가 <strong>${esc(failed?.label ?? "한 단계")}</strong>에서 멈췄습니다. 실패한 단계에서 [다시 시도]하거나 수동 안내를 따라 주세요.</div>`;
  }
  return `<div class="muted">설치 중입니다. 창을 닫아도 설치는 계속됩니다.</div>`;
}

function docsFolderNoteHtml() {
  if (!docsFolder) return "";
  return `
      <div class="between" style="margin-top:12px;">
        <div><strong>여기에 넣은 문서가 자동 색인됩니다</strong><div class="muted mono">${esc(docsFolder)}</div></div>
        <button class="btn btn-sm" type="button" data-flow-action="open-docs">폴더 열기</button>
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
        <span class="card-title">자동 설치 상태</span>
        ${showBar ? `<span class="muted">${flow.pct}%</span>` : ""}
      </div>
      <div class="row">
        <button class="btn btn-sm" type="button" data-flow-action="recheck" ${isRunning ? "disabled" : ""}>다시 점검</button>
        ${flow.status === "failed" ? `<button class="btn btn-sm" type="button" data-flow-action="repair">복구</button>` : ""}
      </div>
    </div>
    ${flowHeaderHtml(flow)}
    ${showBar ? `<div style="margin-top:12px;">${progressBarHtml(flow.pct)}</div>` : ""}
    ${flowStepsHtml(flow, { actions: true, manualOpen })}`;
}

function autostartNoticeHtml(onboarding) {
  const state = onboarding.autoStart ? "켜짐" : "꺼짐";
  const howTo = onboarding.autoStart
    ? "로그인 시 자동으로 백그라운드 서비스와 트레이(macOS: 메뉴 막대) 아이콘이 실행됩니다. 설정 화면이나 트레이 메뉴에서 끌 수 있습니다."
    : "자동 시작이 꺼져 있습니다. 설정 화면이나 트레이 메뉴에서 켤 수 있습니다.";
  return `
    <div class="card">
      <div class="between">
        <div>
          <div><strong>로그인 시 자동 시작: ${state}</strong></div>
          <div class="muted">${howTo}</div>
        </div>
        <div class="row">
          <span class="pill ${onboarding.autoStart ? "pill-ok" : "pill-muted"}">${state}</span>
          <button class="btn btn-sm" type="button" data-go-settings>설정에서 변경</button>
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
      if (flow.status === "done") showToast("설치가 완료되었습니다.");
      else if (flow.status === "partial") showToast(`설치가 완료되었습니다. ${SEMANTIC_OFF_TEXT}`);
      else if (flow.status === "failed") showToast("설치 중 한 단계가 실패했습니다.", "err");
    },
    () => card.isConnected,
  );
}

async function startFlow(card, from) {
  try {
    if (from) manualOpen.delete(from);
    const flow = await apiFetch("/api/onboarding/flow", { method: "POST", body: JSON.stringify(from ? { from } : {}) });
    showFlow(card, flow);
    if (flow.status === "needs_api_key") showToast("LLM 설정을 먼저 저장해 주세요.", "err");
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
    showToast("수동 안내를 복사했습니다.");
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
    ${llmCardHtml(llm, "AI 모델 (LLM)", { submitLabel: llm.provider ? "저장 후 자동 확인" : "저장 후 설치 시작" })}
    <div id="flow-card" class="card"></div>
    ${autostartNoticeHtml(onboarding)}
  `;

  const card = document.getElementById("flow-card");
  showFlow(card, flow);
  bindFlowCard(root, card);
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
