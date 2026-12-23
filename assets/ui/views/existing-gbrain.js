// Existing gbrain: opens when a gbrain of the user's own is already on this PC.
// What was found, what gbrain-dock will and will not do, one choice; nothing changes before the button is pressed.

import { apiFetch, esc, navigateTo, productName, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { foundHtml } from "./existing-gbrain-found.js";
import { startFirstSetupAtCheck } from "./first-setup.js";

const CHOICES = ["use-as-is", "copy", "separate", "later"];
/** Background work, each off until switched on here; the names match the engine's job names. */
const JOBS = ["scheduler", "summaries", "backfill", "watch", "toolFileSync", "toolServer"];
const NEVER_LINES = ["stopsServer", "ownJobs", "update", "toolEntries"];
/** What gbrain-dock adds by itself, whatever is chosen. */
const WILL_LINES = ["autostart"];

/** Where the screen state lives for this visit; null when the view is not open. */
let state = null;

const isCopyAvailable = () => state.view.brain.canCopy;

function choiceHtml(id) {
  const isUnavailable = id === "copy" && !isCopyAvailable();
  const subKey = isUnavailable ? "existingGbrain.choice.copy.unavailable" : `existingGbrain.choice.${id}.sub`;
  return `<button class="fs-choice ${state.choice === id ? "is-on" : ""}" type="button" role="radio" aria-checked="${state.choice === id}" data-eg-choice="${id}" ${isUnavailable ? "disabled" : ""}><span class="fs-choice-text"><b>${esc(t(`existingGbrain.choice.${id}.title`))}</b><small>${esc(t(subKey, { port: state.view.separate.port }))}</small></span></button>`;
}

/** The server switch says more when the brain is a database on another computer. */
const jobSubKey = (job) => (job === "toolServer" && state.view.brain.isRemote ? "existingGbrain.job.toolServer.sub.remote" : `existingGbrain.job.${job}.sub`);

function jobsHtml() {
  const warn = state.view.brain.isRemote ? `<p class="fs-line is-warn">${esc(t("existingGbrain.jobs.remote"))}</p>` : "";
  const rows = JOBS.map((job) => `<label class="fs-tool"><span class="fs-tool-text"><b>${esc(t(`existingGbrain.job.${job}`))}</b><small>${esc(t(jobSubKey(job)))}</small></span><input class="fs-switch" type="checkbox" role="switch" data-eg-job="${job}" ${state.jobs.has(job) ? "checked" : ""}></label>`).join("");
  return `<div class="eg-jobs"><p class="fs-line">${esc(t("existingGbrain.jobs.lead"))}</p>${rows}${warn}</div>`;
}

function screenHtml() {
  // A copy moves the tools to it, so entries do change there
  const never = NEVER_LINES.filter((line) => !(line === "toolEntries" && state.choice === "copy")).map((line) => `<li>${esc(t(`existingGbrain.never.${line}`))}</li>`).join("");
  const will = WILL_LINES.map((line) => `<li>${esc(t(`existingGbrain.will.${line}`, { product: productName() }))}</li>`).join("");
  return `<div class="fs"><div class="fs-stage">
    <header class="fs-top"><img src="/logo.svg" alt="" width="28" height="28"><b>${esc(productName())}</b></header>
    <div class="fs-main">
      <h2>${esc(t("existingGbrain.title"))}</h2>
      <p class="fs-lead">${esc(t("existingGbrain.lead"))}</p>
      <section class="eg-sheet"><h3>${esc(t("existingGbrain.foundTitle"))}</h3>${foundHtml(state.view)}</section>
      <section class="eg-sheet"><h3>${esc(t("existingGbrain.chooseTitle"))}</h3><div class="eg-choices" role="radiogroup">${CHOICES.map((id) => choiceHtml(id) + (id === "use-as-is" && state.choice === id ? jobsHtml() : "")).join("")}</div></section>
      <section class="eg-sheet"><h3>${esc(t("existingGbrain.neverTitle", { product: productName() }))}</h3><ul class="eg-never">${never}</ul></section>
      <section class="eg-sheet"><h3>${esc(t("existingGbrain.willTitle", { product: productName() }))}</h3><ul class="eg-never">${will}</ul></section>
    </div>
    <footer class="fs-bar"><span class="muted">${esc(t("existingGbrain.barNote"))}</span><button class="btn btn-primary fs-big" type="button" data-eg-go>${esc(t(`existingGbrain.go.${state.choice}`))}</button></footer>
  </div></div>`;
}

function paint() {
  if (state) state.root.innerHTML = screenHtml();
}

/** Copy goes through the guided copy screen; the others are answered here. */
async function submit() {
  const { choice } = state;
  if (choice === "copy") {
    startFirstSetupAtCheck();
    return navigateTo("first-setup");
  }
  try {
    await apiFetch("/api/existing-gbrain/answer", { method: "POST", body: JSON.stringify({ choice, jobs: choice === "use-as-is" ? [...state.jobs] : undefined }) });
    // A separate brain starts its own install steps; the others go back to the dashboard
    if (choice === "separate") {
      await apiFetch("/api/onboarding/flow", { method: "POST", body: "{}" }).catch(() => {});
      return navigateTo("onboarding");
    }
    navigateTo("dashboard");
  } catch (error) {
    // Event handlers have no caller to report to: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}

function onClick(event) {
  const choice = event.target.closest("[data-eg-choice]");
  if (choice && !choice.disabled) {
    state.choice = choice.dataset.egChoice;
    paint();
    state.root.querySelector(`[data-eg-choice="${state.choice}"]`)?.focus();
    return;
  }
  const go = event.target.closest("[data-eg-go]");
  if (go) void withBusy(go, submit);
}

function onChange(event) {
  const job = event.target.dataset?.egJob;
  if (!job) return;
  if (event.target.checked) state.jobs.add(job);
  else state.jobs.delete(job);
}

export async function renderExistingGbrain(root, ctx) {
  if (ctx.refresh && state) return;
  const view = await apiFetch("/api/existing-gbrain", { signal: ctx.signal });
  // Nothing of the user's own here (or already handled by another window): nothing to ask
  if (!view.isFound) return navigateTo("dashboard");
  state = { root, view, choice: view.choice === "later" ? "later" : "use-as-is", jobs: new Set(view.enabledJobs) };
  root.onclick = onClick;
  root.onchange = onChange;
  paint();
}
