// Install flow pieces shared by the onboarding page and the dashboard's repair progress: step rows, the overall bar
// and a 1-second poller of GET /api/onboarding/flow.

import { apiFetch, esc } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";

export const STEP_META = {
  pending: { icon: "circle", label: t("flow.statusPending"), cls: "pill-muted" },
  running: { icon: "progress", label: t("flow.statusRunning"), cls: "pill-info" },
  done: { icon: "check", label: t("flow.statusDone"), cls: "pill-ok" },
  skipped: { icon: "minus", label: t("flow.statusSkipped"), cls: "pill-muted" },
  failed: { icon: "close", label: t("flow.statusFailed"), cls: "pill-err" },
};

/** What a skipped step found already in place, in the step's own terms. */
const SKIPPED_LABEL = {
  ports: t("flow.skippedPorts"),
  bun: t("flow.skippedInstalled"),
  "gbrain-install": t("flow.skippedInstalled"),
  brain: t("flow.skippedConfigured"),
  ollama: t("flow.skippedInstalled"),
  "ollama-model": t("flow.skippedInstalled"),
  serve: t("flow.skippedRunning"),
  harness: t("flow.skippedConnected"),
  autostart: t("flow.skippedConfigured"),
};

/** An optional step (Ollama, the embedding model) that failed: the flow went on with keyword search only. */
const OPTIONAL_FAILED = { icon: "statusWarn", label: t("flow.semanticOffLabel"), cls: "pill-warn" };

export const SEMANTIC_OFF_TEXT = t("flow.semanticOffText");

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
      <button class="btn btn-primary btn-sm" type="button" data-flow-action="retry" data-step="${esc(step.id)}">${t("flow.retry")}</button>
      <button class="btn btn-sm" type="button" data-flow-action="manual" data-step="${esc(step.id)}" aria-expanded="${manualOpen}">${t("flow.manualGuide")}</button>
    </div>
    ${
      manualOpen
        ? `<div class="flow-manual">
        <pre class="code-block mono">${esc(step.manual)}</pre>
        <button class="btn btn-sm" type="button" data-flow-action="copy-manual" data-step="${esc(step.id)}">${t("flow.copy")}</button>
      </div>`
        : ""
    }`;
}

function stepRowHtml(step, { actions, manualOpen }) {
  const meta = stepMeta(step);
  const progress = step.status === "running" && step.progress;
  return `
    <li class="flow-step flow-${esc(step.status)}${step.status === "failed" && step.optional ? " flow-optional" : ""}">
      <span class="flow-icon" aria-hidden="true">${icon(meta.icon)}</span>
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
        ${step.status === "failed" && step.optional ? `<div class="muted">${t("flow.optionalFailedHint", { semanticOff: SEMANTIC_OFF_TEXT })}</div>` : ""}
        ${step.status === "failed" && actions ? failedActionsHtml(step, manualOpen.has(step.id)) : ""}
      </div>
    </li>`;
}

/** Step list; with actions, a failed step gets retry and manual-guide buttons (data-flow-action buttons). */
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

/** A poll that gets no answer within this long is given up and tried again, so one stuck request cannot freeze the progress. */
const POLL_TIMEOUT_MS = 8_000;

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
      const flow = await apiFetch("/api/onboarding/flow", { signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
      if (stopped || !isAlive()) return stop();
      onView(flow);
      if (flow.status !== "running") return stop();
    } catch {
      // A missed or hung poll (engine busy restarting the server) is retried on the next tick.
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  timer = setTimeout(tick, intervalMs);
  return stop;
}
