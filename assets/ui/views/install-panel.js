// Install screen: one plain sentence, one real bar, the live command or path blended in, finished steps as one line.
// Structure is rebuilt only when a step changes state; the sentence, bar and live line are patched in place so hover, copy and motion are not reset by the 1-second poll.

import { firstRunStep, copyText, esc, productName, showToast } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { formatSize } from "./first-setup-existing.js";

/** Seconds without a new output line after which the line says what the step waits for. */
const QUIET_SECONDS_BEFORE_WAITING_NOTE = 20;
/** The estimate is shown only after this long, when a measured speed exists. */
const MINIMUM_SECONDS_FOR_ESTIMATE = 5;
const MONOSPACE_WIDTH_RATIO = 0.6;
const SENTENCE_SWAP_MILLISECONDS = 140;
/** Rows that change place when a step finishes glide to the new spot instead of jumping (same values as --fs-duration and --fs-ease). */
const ROW_GLIDE_MILLISECONDS = 240;
const ROW_GLIDE_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const isReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Home folder of any OS > "~" (also keeps the user name off the screen). */
export function tildeHome(text) {
  return String(text)
    .replace(/\/Users\/[^/\s]+/g, "~")
    .replace(/\/home\/[^/\s]+/g, "~")
    .replace(/[A-Za-z]:\\Users\\[^\\\s]+/g, "~");
}

/** Cuts the middle so the start (the command) and the end (the file) both stay readable. */
export function cutMiddle(text, maxCharacters) {
  if (text.length <= maxCharacters || maxCharacters < 12) return text;
  const keep = maxCharacters - 1;
  const head = Math.ceil(keep * 0.55);
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`;
}

function formatDuration(seconds) {
  return seconds >= 90 ? t("install.minutes", { count: Math.round(seconds / 60) }) : t("install.seconds", { count: Math.max(5, Math.round(seconds / 5) * 5) });
}

const isFinishedStatus = (status) => status === "done" || status === "skipped";

/** Whole-flow ratio 0..1: finished steps plus the running step's known fraction; only moves with real work. */
function flowRatio(flow) {
  const finished = flow.steps.filter((step) => isFinishedStatus(step.status) || (step.status === "failed" && step.optional)).length;
  const running = flow.steps.find((step) => step.id === flow.currentStep);
  const fraction = running?.progress?.pct != null ? running.progress.pct / 100 : 0;
  return Math.min((finished + fraction) / flow.steps.length, 1);
}

function stepRowHtml(step, isCurrent) {
  const state = isFinishedStatus(step.status) || (step.status === "failed" && step.optional) ? "done" : isCurrent ? "current" : step.status === "failed" ? "failed" : "pending";
  const mark = state === "done" ? icon("check", { size: "small" }) : state === "failed" ? icon("close", { size: "small" }) : "";
  const live = isCurrent ? `<div class="ip-live" data-ip-live><span class="ip-live-text mono" data-ip-live-text></span><button class="ip-copy" type="button" data-ip-copy aria-label="${esc(t("install.copyLine"))}" title="${esc(t("install.copyLine"))}">${icon("copy", { size: "small" })}</button></div>` : "";
  return `<li class="ip-step is-${state}" data-ip-step="${esc(step.id)}"><span class="ip-mark" aria-hidden="true">${mark}</span><div class="ip-step-body"><span class="ip-step-label">${esc(t(`install.label.${step.id}`))}</span>${live}</div></li>`;
}

const topHtml = () => `<header class="ip-top"><img src="/logo.svg" alt="" width="28" height="28"><b>${esc(productName())}</b></header>`;

/** Failed: one sentence, the last real output line, one button (the manual text stays one click away). */
function failedHtml(flow) {
  const step = flow.steps.find((candidate) => candidate.id === flow.failedStep);
  const detail = String(step?.detail ?? "").trim().split("\n").filter(Boolean).pop() ?? "";
  const shown = tildeHome(detail);
  return `
    <h2 class="ip-title">${esc(t("install.failedTitle", { step: t(`install.label.${step?.id}`) }))}</h2>
    <p class="ip-lead">${esc(t("install.failedBody"))}</p>
    ${shown ? `<div class="ip-error mono" title="${esc(shown)}">${esc(shown)}</div>` : ""}
    <div class="ip-actions">
      <button class="btn btn-primary fs-big" type="button" data-flow-action="retry" data-step="${esc(step?.id ?? "")}">${esc(t("install.tryAgain"))}</button>
      <button class="btn btn-ghost" type="button" data-ip-manual-toggle aria-expanded="false">${esc(t("install.byHand"))}</button>
    </div>
    <pre class="ip-manual mono" data-ip-manual hidden>${esc(step?.manual ?? "")}</pre>`;
}

/** Ready: one sentence and the one next thing; the folder choice (first run) or the dashboard button (later) follows. */
function doneHtml(flow, { isFirstRun }) {
  const isPartial = flow.status === "partial";
  // The heading says what this step is for: after the folders are chosen it no longer announces them as next
  const isLastStep = isFirstRun && firstRunStep() === "sessions";
  const title = isLastStep ? t("install.lastTitle") : t("install.readyTitle");
  const lead = isLastStep ? t("install.lastLead") : `${t("install.readyBody")}${isFirstRun ? ` ${t("install.readyNext")}` : ""}`;
  return `
    <h2 class="ip-title">${esc(title)}</h2>
    <p class="ip-lead">${esc(lead)}</p>
    ${isPartial ? `<p class="ip-note">${esc(t("install.readyPartial"))}</p>` : ""}
    ${isFirstRun ? "" : `<div class="ip-actions"><button class="btn btn-primary fs-big" type="button" data-flow-action="dashboard">${esc(t("onboarding.toDashboard"))}</button><button class="btn btn-ghost" type="button" data-flow-action="recheck">${esc(t("install.recheck"))}</button></div>`}`;
}

function runningHtml() {
  return `
    <h2 class="ip-title" data-ip-title></h2>
    <p class="ip-lead">${esc(t("install.keepOpen"))}</p>
    <div class="ip-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i data-ip-fill></i></div>
    <div class="ip-bar-caption"><span data-ip-left></span><span data-ip-right></span></div>`;
}

/** Same layout for every state: the step list stays, so nothing jumps when the state changes. */
function panelHtml(flow, options) {
  const head = flow.status === "running" ? runningHtml() : flow.status === "failed" ? failedHtml(flow) : doneHtml(flow, options);
  const rows = flow.steps.map((step) => stepRowHtml(step, flow.status === "running" && step.id === flow.currentStep)).join("");
  return `<div class="ip ${options.isFirstRun ? "is-first-run" : ""}" data-ip-state="${esc(flow.status)}">${options.isFirstRun ? topHtml() : ""}<div class="ip-head">${head}</div><ol class="ip-steps">${rows}</ol></div>`;
}

const structureKey = (flow) => `${flow.status}|${flow.currentStep}|${flow.steps.map((step) => step.status).join(",")}|${firstRunStep() ?? ""}`;

/**
 * Mounts the panel into `host`; the returned update(flow) redraws structure when a step changed state and patches the live parts otherwise.
 * isFirstRun: logo on top and the dashboard button left out (the next step follows below).
 */
export function mountInstallPanel(host, { isFirstRun }) {
  let key = "";
  let liveStep = null;
  let lastLine = "";
  let lastLineAt = Date.now();
  let startedStepAt = Date.now();
  let shownSentence = "";
  let maxRatio = 0;

  host.onclick = (event) => {
    const toggle = event.target.closest("[data-ip-manual-toggle]");
    if (toggle) {
      const manual = host.querySelector("[data-ip-manual]");
      manual.toggleAttribute("hidden");
      toggle.setAttribute("aria-expanded", String(!manual.hidden));
    }
    if (event.target.closest("[data-ip-copy]")) {
      const full = host.querySelector("[data-ip-live-text]")?.title ?? "";
      void copyText(full).then(() => showToast(t("install.copied"))).catch((error) => showToast(error.message, "err"));
    }
  };

  function setSentence(text) {
    const title = host.querySelector("[data-ip-title]");
    if (!title || shownSentence === text) return;
    const isFirst = shownSentence === "";
    shownSentence = text;
    if (isFirst) {
      title.textContent = text;
      return;
    }
    // Old sentence fades out, the new one fades in (opacity only)
    title.classList.add("is-swapping");
    setTimeout(() => {
      title.textContent = text;
      title.classList.remove("is-swapping");
    }, SENTENCE_SWAP_MILLISECONDS);
  }

  function setLiveLine(step) {
    const holder = host.querySelector("[data-ip-live-text]");
    if (!holder) return;
    const live = holder.closest("[data-ip-live]");
    const progress = step.progress;
    if (progress?.line && progress.line !== lastLine) {
      lastLine = progress.line;
      lastLineAt = Date.now();
    }
    const isQuiet = Date.now() - lastLineAt > QUIET_SECONDS_BEFORE_WAITING_NOTE * 1000;
    const full = tildeHome(lastLine);
    if (isQuiet || !full) {
      // Nothing new for a while: say what the step waits for instead of showing a frozen line
      const note = isQuiet ? t(`install.waits.${step.id}`) : "";
      holder.textContent = note;
      holder.title = note;
      holder.classList.toggle("is-note", Boolean(note));
      live.classList.toggle("is-empty", !note);
      return;
    }
    const characters = Math.floor(holder.parentElement.clientWidth / (13 * MONOSPACE_WIDTH_RATIO)) - 4;
    holder.classList.remove("is-note");
    live.classList.remove("is-empty");
    holder.textContent = cutMiddle(full, Math.max(characters, 24));
    holder.title = full;
  }

  function setBar(flow, step) {
    const fill = host.querySelector("[data-ip-fill]");
    if (!fill) return;
    maxRatio = Math.max(maxRatio, flowRatio(flow));
    fill.style.transform = `scaleX(${maxRatio})`;
    fill.parentElement.setAttribute("aria-valuenow", String(Math.round(maxRatio * 100)));
    const progress = step?.progress;
    const left = host.querySelector("[data-ip-left]");
    const right = host.querySelector("[data-ip-right]");
    const finishedCount = flow.steps.filter((candidate) => isFinishedStatus(candidate.status)).length;
    const isSizeKnown = progress?.total && progress.bytes != null;
    // The bar is the whole install; the size belongs to the running step, so the caption says both
    const stepText = t("install.stepCount", { current: Math.min(finishedCount + 1, flow.steps.length), total: flow.steps.length });
    left.textContent = isSizeKnown ? `${stepText} \u00b7 ${t("install.sizeOf", { done: formatSize(progress.bytes), total: formatSize(progress.total) })}` : stepText;
    // The estimate comes from the measured speed of this step only
    const elapsedSeconds = (Date.now() - startedStepAt) / 1000;
    const isEstimateKnown = isSizeKnown && elapsedSeconds >= MINIMUM_SECONDS_FOR_ESTIMATE && progress.bytes > 0 && progress.bytes < progress.total;
    right.textContent = isEstimateKnown ? t("install.remaining", { time: formatDuration(((progress.total - progress.bytes) / progress.bytes) * elapsedSeconds) }) : "";
  }

  return function update(flow) {
    const nextKey = structureKey(flow);
    const isRebuilt = nextKey !== key;
    if (isRebuilt) {
      const previousSteps = new Set([...host.querySelectorAll(".ip-step.is-done")].map((row) => row.dataset.ipStep));
      const previousTops = new Map([...host.querySelectorAll(".ip-step")].map((row) => [row.dataset.ipStep, row.getBoundingClientRect().top]));
      host.innerHTML = panelHtml(flow, { isFirstRun });
      if (!isReducedMotion()) {
        for (const row of host.querySelectorAll(".ip-step")) {
          const shift = (previousTops.get(row.dataset.ipStep) ?? row.getBoundingClientRect().top) - row.getBoundingClientRect().top;
          if (Math.abs(shift) > 1) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: ROW_GLIDE_MILLISECONDS, easing: ROW_GLIDE_EASING });
        }
      }
      // Only rows that just finished or just began animate; the rest stay still
      host.querySelectorAll(".ip-step.is-done").forEach((row) => row.classList.toggle("is-new", !previousSteps.has(row.dataset.ipStep) && key !== ""));
      if (key === "") host.querySelector(".ip")?.classList.add("is-entering");
      key = nextKey;
      shownSentence = "";
    }
    const step = flow.steps.find((candidate) => candidate.id === flow.currentStep);
    if (flow.status !== "running" || !step) return;
    if (liveStep !== step.id || isRebuilt) {
      if (liveStep !== step.id) {
        liveStep = step.id;
        lastLine = "";
        lastLineAt = Date.now();
        startedStepAt = Date.now();
      }
    }
    setSentence(t(`install.sentence.${step.id}`));
    setLiveLine(step);
    setBar(flow, step);
  };
}
