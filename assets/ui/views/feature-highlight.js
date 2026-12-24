// The card that points an existing user at one feature. The engine says which one (core/highlights.ts); this file
// draws it, stores the answer and, on "Try it", takes the person to the control without pressing it.
import { apiFetch, esc, navigateTo, showToast } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { featureArtHtml, HIGHLIGHT_TARGETS } from "./feature-art.js";

const FIND_EVERY_MS = 200;
const FIND_TRIES = 50;
const FLASH_MS = 3600;

let next = null;
let isFetched = false;
let isAnswered = false;

/** Asked once per visit: the engine decides from what it knows now. */
export async function loadHighlight(onLoaded) {
  if (isFetched) return;
  isFetched = true;
  next = (await apiFetch("/api/highlights").catch(() => null))?.next ?? null;
  onLoaded();
}

/** One card per visit: after an answer no other card is offered until the page is opened again. */
export const isVisitAnswered = () => isAnswered;
export const pendingHighlight = () => (isAnswered ? null : next);

async function store(id) {
  isAnswered = true;
  try {
    await apiFetch("/api/highlights", { method: "POST", body: JSON.stringify({ id }) });
    return true;
  } catch (error) {
    // The card stays away for this visit and comes back on a later one.
    showToast(error.message, "err");
    return false;
  }
}

function pointAt(selector) {
  let tries = 0;
  let previous = null;
  const timer = setInterval(() => {
    const target = document.querySelector(selector);
    // Screens redraw while they load: point only once the same element stayed for one round
    if (target && target === previous) {
      clearInterval(timer);
      const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ block: "center", behavior: isStill ? "auto" : "smooth" });
      target.classList.add("feature-flash");
      (target.matches("button") ? target : target.querySelector("button"))?.focus({ preventScroll: true });
      setTimeout(() => target.classList.remove("feature-flash"), FLASH_MS);
    }
    previous = target;
    if (++tries >= FIND_TRIES) clearInterval(timer);
  }, FIND_EVERY_MS);
}

async function later(holder, id) {
  holder.innerHTML = "";
  if (await store(id)) showToast(t(`features.highlight.${id}.later`));
}

async function tryIt(holder, id) {
  holder.innerHTML = "";
  await store(id);
  const { view, selector } = HIGHLIGHT_TARGETS[id];
  navigateTo(view);
  pointAt(selector);
}

function cardHtml(id) {
  return `<aside class="trial-card" role="complementary" aria-labelledby="trial-card-title" data-card="${esc(id)}">
    ${featureArtHtml(id)}
    <button type="button" class="trial-close" data-later aria-label="${esc(t("features.close"))}">${icon("close", { size: 14 })}</button>
    <div class="trial-card-body">
      <div class="trial-eyebrow">${t("features.eyebrow")}</div>
      <h2 id="trial-card-title">${t(`features.highlight.${id}.title`)}</h2>
      <p>${t(`features.highlight.${id}.line`)}</p>
      <div class="trial-actions">
        <button type="button" class="btn btn-sm btn-ghost" data-later>${t("features.notNow")}</button>
        <button type="button" class="btn btn-sm btn-primary" data-try>${t("features.tryIt")}</button>
      </div>
    </div>
  </aside>`;
}

export function drawHighlight(holder, id) {
  if (holder.querySelector(`[data-card="${id}"]`)) return;
  holder.innerHTML = cardHtml(id);
  for (const button of holder.querySelectorAll("[data-later]")) button.addEventListener("click", () => void later(holder, id));
  holder.querySelector("[data-try]").addEventListener("click", () => void tryIt(holder, id));
}

/** Esc means "Not now", unless a dialog is open or the person is typing. */
export function dismissHighlight(holder) {
  const card = holder.querySelector("[data-card]");
  if (!card || !(card.dataset.card in HIGHLIGHT_TARGETS)) return false;
  if (document.activeElement?.matches("input, textarea, select")) return false;
  void later(holder, card.dataset.card);
  return true;
}
