// Install flow pieces shared by the onboarding page and the dashboard's repair progress: step rows, the overall bar
// and a 1-second poller of GET /api/onboarding/flow.

import { apiFetch, esc } from "../core.js";

export const STEP_META = {
  pending: { icon: "○", label: "대기", cls: "pill-muted" },
  running: { icon: "◐", label: "진행 중", cls: "pill-info" },
  done: { icon: "✓", label: "완료", cls: "pill-ok" },
  skipped: { icon: "✓", label: "이미 준비됨", cls: "pill-muted" },
  failed: { icon: "✕", label: "실패", cls: "pill-err" },
};

/** What a skipped step found already in place, in the step's own terms. */
const SKIPPED_LABEL = {
  ports: "이미 확정됨",
  bun: "이미 설치됨",
  "gbrain-install": "이미 설치됨",
  brain: "이미 설정됨",
  ollama: "이미 설치됨",
  "ollama-model": "이미 설치됨",
  serve: "이미 실행 중",
  harness: "이미 연결됨",
  autostart: "이미 설정됨",
};

/** An optional step (Ollama, the embedding model) that failed: the flow went on with keyword search only. */
const OPTIONAL_FAILED = { icon: "!", label: "의미 검색 꺼짐", cls: "pill-warn" };

export const SEMANTIC_OFF_TEXT = "의미 검색 꺼짐 (키워드 검색만 사용)";

/** Pill icon, label and class of one step row. */
export function stepMeta(step) {
  if (step.status === "skipped") return { ...STEP_META.skipped, label: SKIPPED_LABEL[step.id] ?? STEP_META.skipped.label };
  if (step.status === "failed" && step.optional) return OPTIONAL_FAILED;
  return STEP_META[step.status] ?? STEP_META.pending;
}

export function progressBarHtml(pct) {
  const width = Math.min(Math.max(Number(pct) || 0, 0), 100);
  return `<div class="progress-track"><div class="progress-fill" style="width:${width}%;"></div></div>`;
}

/** Phase and percentage of the running step, e.g. "download 42%". */
export function stepProgressText(progress) {
  if (!progress) return "";
  return [progress.phase, progress.pct != null ? `${progress.pct}%` : ""].filter(Boolean).join(" ");
}

function failedActionsHtml(step, manualOpen) {
  return `
    <div class="row flow-actions">
      <button class="btn btn-primary btn-sm" type="button" data-flow-action="retry" data-step="${esc(step.id)}">다시 시도</button>
      <button class="btn btn-sm" type="button" data-flow-action="manual" data-step="${esc(step.id)}" aria-expanded="${manualOpen}">수동 안내</button>
    </div>
    ${
      manualOpen
        ? `<div class="flow-manual">
        <pre class="code-block mono">${esc(step.manual)}</pre>
        <button class="btn btn-sm" type="button" data-flow-action="copy-manual" data-step="${esc(step.id)}">복사</button>
      </div>`
        : ""
    }`;
}

function stepRowHtml(step, { actions, manualOpen }) {
  const meta = stepMeta(step);
  const progress = step.status === "running" && step.progress;
  return `
    <li class="flow-step flow-${esc(step.status)}${step.status === "failed" && step.optional ? " flow-optional" : ""}">
      <span class="flow-icon" aria-hidden="true">${meta.icon}</span>
      <div class="flow-body">
        <div class="between">
          <strong>${esc(step.label)}</strong>
          <span class="pill ${meta.cls}">${esc(meta.label)}</span>
        </div>
        ${step.detail ? `<div class="muted flow-detail" title="${esc(step.detail)}">${esc(step.detail)}</div>` : ""}
        ${
          progress
            ? `<div class="flow-progress">${progress.pct != null ? progressBarHtml(progress.pct) : ""}<div class="muted">${esc(stepProgressText(progress))}</div></div>`
            : ""
        }
        ${step.status === "failed" && step.optional ? `<div class="muted">${SEMANTIC_OFF_TEXT}. 다시 시도해 성공하면 의미 검색이 켜집니다.</div>` : ""}
        ${step.status === "failed" && actions ? failedActionsHtml(step, manualOpen.has(step.id)) : ""}
      </div>
    </li>`;
}

/** Step list; with actions, a failed step gets 다시 시도 and 수동 안내 (data-flow-action buttons). */
export function flowStepsHtml(flow, { actions = false, manualOpen = new Set() } = {}) {
  return `<ol class="flow-steps">${flow.steps.map((step) => stepRowHtml(step, { actions, manualOpen })).join("")}</ol>`;
}

/** Label of the running step with its progress, for one-line summaries. */
export function currentStepText(flow) {
  const step = flow.steps.find((candidate) => candidate.id === flow.currentStep);
  if (!step) return "";
  const progress = stepProgressText(step.progress);
  return progress ? `${step.label} · ${progress}` : step.label;
}

/**
 * Polls the flow every second while `isAlive()` holds and the flow runs; onView gets every state, the last one included.
 * Returns a stop function.
 */
export function pollFlow(onView, isAlive, intervalMs = 1000) {
  let timer = null;
  let stopped = false;
  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
  const tick = async () => {
    if (stopped || !isAlive()) return stop();
    try {
      const flow = await apiFetch("/api/onboarding/flow");
      if (stopped || !isAlive()) return stop();
      onView(flow);
      if (flow.status !== "running") return stop();
    } catch {
      // A missed poll (engine busy restarting the server) is retried on the next tick.
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  timer = setTimeout(tick, intervalMs);
  return stop;
}
