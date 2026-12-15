// The first-run guide: three explanation slides, one question (how to use it), then the steps of the chosen way.
// It covers the whole window. It opens by itself only when nothing is set up, and from Settings at any time.

import { icon as lineIcon } from "../icons.js";
import { apiFetch, esc, navigateTo, productName } from "../core.js";
import { t } from "../i18n.js";
import { bindLanguagePicker, languagePickerHtml } from "./language.js";
import { mountFinish } from "./guide-finish.js";
import { SLIDES } from "./guide-slides.js";
import { mountStep } from "./guide-steps.js";
import { skelBody } from "../loader.js";

/** Kept for this window only: closed with "Later", and the slides already seen (a language change reloads the page). */
const LATER = "gbrain-dock-guide-later";
const SEEN = "gbrain-dock-guide-seen";

const ICONS = {
  "setup/mode-solo": '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  "setup/mode-join-team": '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-5.5 6-5.5s6 2 6 5.5M17 8v6M14 11h6"/>',
  "setup/mode-host-team": '<rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="14" width="16" height="7" rx="2"/><path d="M8 6.5h.01M8 17.5h.01"/>',
};
const FALLBACK_ICON = '<circle cx="12" cy="12" r="8"/>';
const icon = (asset) => `<svg class="guide-mode-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[asset] ?? FALLBACK_ICON}</svg>`;

/** Whether the guide should open on its own. A failure to tell never puts it in the way. */
export async function shouldOpenGuide() {
  if (sessionStorage.getItem(LATER)) return false;
  try {
    if ((await apiFetch("/api/setup/detect")).setUp) return false;
  } catch {
    // Without the answer the console opens as usual.
    return false;
  }
  try {
    // An install that is already running shows its progress; the guide would only be in its way.
    return (await apiFetch("/api/onboarding/flow")).status !== "running";
  } catch {
    return true;
  }
}

/** Where the guide is. Reset on every visit; kept while the view is only refreshed. */
let state = null;

const isDone = (mode, detection) => (mode.id === "solo" ? detection.localStore.initialized : mode.id === "join-team" ? detection.teamStores.length > 0 : false);

function close(view) {
  sessionStorage.setItem(LATER, "1");
  state = null;
  void navigateTo(view);
}

function frameHtml(body) {
  return `<div class="guide">
    <header class="guide-top">
      <span class="guide-brand"><img src="/logo.svg" width="24" height="24" alt="">${esc(productName())}</span>
      <span class="row">${languagePickerHtml("guide-language")}<button class="btn btn-ghost btn-sm" type="button" data-later>${t(state.detection.setUp ? "guide.close" : "guide.later")}</button></span>
    </header>
    ${body}
  </div>`;
}

function slidesHtml() {
  const slide = SLIDES[state.slide];
  const dots = SLIDES.map((_, index) => `<span class="guide-dot ${index === state.slide ? "is-current" : ""}"></span>`).join("");
  return `<section class="card guide-card guide-slide">
      ${slide.art()}
      <h2 tabindex="-1" data-title>${t(slide.title)}</h2>
      <p>${t(slide.body)}</p>
      <div class="guide-dots" aria-label="${esc(t("guide.slideOf", { n: state.slide + 1, total: SLIDES.length }))}" role="img">${dots}</div>
      <div class="guide-actions guide-actions-split">
        <button class="btn btn-ghost" type="button" data-skip-slides>${t("guide.skip")}</button>
        <span class="row">${state.slide ? `<button class="btn" type="button" data-back>${t("guide.back")}</button>` : ""}<button class="btn btn-primary" type="button" data-next>${t("guide.next")}</button></span>
      </div>
    </section>`;
}

function chooseHtml() {
  const cards = state.modes.map((mode) => `
      <button class="card guide-mode" type="button" data-mode="${esc(mode.id)}" ${mode.available ? "" : "disabled"}>
        ${icon(mode.asset)}
        <span class="guide-mode-text"><span class="guide-mode-title">${esc(mode.title)}</span><span class="muted">${esc(mode.body)}</span></span>
        ${!mode.available ? `<span class="pill pill-muted">${t("guide.notYet")}</span>` : isDone(mode, state.detection) ? `<span class="pill pill-ok">${t("guide.alreadySet")}</span>` : ""}
      </button>`);
  return `<section class="guide-choose">
      <h2 tabindex="-1" data-title>${t("guide.question")}</h2>
      <p class="muted">${t("guide.questionHelp")}</p>
      <div class="guide-modes">${cards.join("")}</div>
      <button class="btn btn-ghost btn-sm" type="button" data-explain>${t("guide.explain")}</button>
    </section>`;
}

const currentMode = () => state.modes.find((mode) => mode.id === state.modeId);

function stepsHtml() {
  const mode = currentMode();
  const names = [...mode.steps.map((step) => step.title), t("guide.checkTitle")];
  const list = names.map((name, index) => {
    const result = state.results[mode.steps[index]?.id];
    const mark = index === state.index ? "is-current" : result ? (result.skipped ? "is-skipped" : "is-done") : "";
    return `<li class="step-dot ${mark}" ${index === state.index ? 'aria-current="step"' : ""}><span class="step-num">${mark === "is-done" ? lineIcon("check", { size: "small" }) : mark === "is-skipped" ? lineIcon("minus", { size: "small" }) : index + 1}</span><span>${esc(name)}</span></li>`;
  });
  const step = mode.steps[state.index];
  // Each line names its step: two steps may report the same words ("Installed.").
  const results = mode.steps.map((entry) => ({ title: entry.title, result: state.results[entry.id] })).filter(({ result }) => result && !result.skipped);
  return `<section>
      <ol class="step-dots guide-step-dots" aria-label="${esc(mode.title)}">${list.join("")}</ol>
      <div class="card guide-card">
        <h2 tabindex="-1" data-title>${esc(step ? step.title : t("guide.checkTitle"))}</h2>
        ${step ? `<p>${esc(step.body)}</p>` : `<ul class="guide-results">${results.map(({ title, result }) => `<li><strong>${esc(title)}</strong> · ${esc(result.detail)}</li>`).join("")}</ul>`}
        <div data-step-body></div>
      </div>
      <button class="btn btn-ghost btn-sm" type="button" data-choose>${t("guide.backToChoice")}</button>
    </section>`;
}

function advance(result) {
  const step = currentMode().steps[state.index];
  state.results[step.id] = result;
  state.index++;
  paint();
}

function start(modeId) {
  Object.assign(state, { screen: "steps", modeId, index: 0, results: {}, joined: null });
  paint();
}

function mountCurrent(body) {
  const mode = currentMode();
  const step = mode.steps[state.index];
  if (step) {
    return mountStep(body, {
      mode,
      step,
      done: advance,
      skip: () => advance({ skipped: true }),
      joined: (store) => (state.joined = store),
      showProgress: () => close("onboarding"),
    });
  }
  const joining = mode.id === "join-team";
  mountFinish(body, {
    target: joining ? (state.joined?.id ?? state.detection.teamStores.at(-1)?.id ?? null) : "local",
    offerLocal: joining && !state.detection.localStore.initialized,
    actions: { alsoLocal: () => start("solo"), close },
  });
}

function paint() {
  const { root, screen } = state;
  root.innerHTML = frameHtml(screen === "slides" ? slidesHtml() : screen === "choose" ? chooseHtml() : stepsHtml());
  bindLanguagePicker("guide-language");
  if (screen === "steps") mountCurrent(root.querySelector("[data-step-body]"));
  root.querySelector("[data-title]")?.focus({ preventScroll: true });
}

function choose() {
  sessionStorage.setItem(SEEN, "1");
  state.screen = "choose";
  paint();
  // What is set up may have changed since the guide opened.
  const mine = state;
  void apiFetch("/api/setup/detect").then((detection) => {
    if (state !== mine || mine.screen !== "choose") return;
    mine.detection = detection;
    paint();
  });
}

function onClick(event) {
  if (!state) return;
  const on = (selector) => event.target.closest(selector);
  if (on("[data-later]")) return close(state.detection.setUp ? "dashboard" : "onboarding");
  if (on("[data-skip-slides]")) return choose();
  if (on("[data-next]")) {
    if (state.slide + 1 >= SLIDES.length) return choose();
    state.slide++;
    return paint();
  }
  if (on("[data-back]")) {
    state.slide--;
    return paint();
  }
  if (on("[data-explain]")) {
    Object.assign(state, { screen: "slides", slide: 0 });
    return paint();
  }
  if (on("[data-choose]")) return choose();
  const mode = on("[data-mode]");
  if (mode) start(mode.dataset.mode);
}

export async function renderGuide(root, ctx) {
  if (ctx.refresh && state) return;
  ctx.frame(`<div class="card" aria-busy="true">${skelBody([70], { hasTitle: true })}</div>`);
  const [detection, { modes }] = await Promise.all([apiFetch("/api/setup/detect", { signal: ctx.signal }), apiFetch("/api/setup/modes", { signal: ctx.signal })]);
  if (!ctx.alive) return;
  const skipSlides = detection.setUp || sessionStorage.getItem(SEEN);
  state = { root, detection, modes, screen: skipSlides ? "choose" : "slides", slide: 0, modeId: null, index: 0, results: {}, joined: null };
  root.onclick = onClick;
  paint();
}
