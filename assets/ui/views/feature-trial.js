// The three faces of a trial feature: the introduction card, the preview mode (the bar) and nothing.
import { esc, showToast } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { knownFeatures, previewedFeatureId, saveFeature, startPreview, stopPreview } from "../features.js";
import { featureArtHtml, HIGHLIGHT_TARGETS } from "./feature-art.js";
import { dismissHighlight, drawHighlight, isVisitAnswered, loadHighlight, pendingHighlight } from "./feature-highlight.js";
import { closePanel, drawPanel, openPanelId } from "./feature-panel.js";

const cardSlot = () => document.getElementById("trial-root");
const barSlot = () => document.getElementById("trial-bar-slot");

function cardHtml(id) {
  return `<aside class="trial-card" role="complementary" aria-labelledby="trial-card-title" data-card="${esc(id)}">
    ${featureArtHtml(id)}
    <div class="trial-card-body">
      <div class="trial-eyebrow">${t("features.eyebrow")}</div>
      <h2 id="trial-card-title">${t(`features.${id}.title`)}</h2>
      <p>${t(`features.${id}.line`)}</p>
      <div class="trial-actions">
        <button type="button" class="btn btn-sm btn-ghost" data-later>${t("features.notNow")}</button>
        <button type="button" class="btn btn-sm btn-primary" data-preview>${t("features.preview")}</button>
      </div>
    </div>
  </aside>`;
}

function barHtml(id) {
  return `<div class="trial-bar" role="region" aria-label="${esc(t("features.previewRegion"))}">
    <span class="trial-bar-icon" aria-hidden="true">${icon("eye", { size: 16 })}</span>
    <span class="trial-bar-text"><strong>${t("features.previewing", { title: t(`features.${id}.title`) })}</strong><span>${t(`features.${id}.previewHint`)}</span></span>
    <span class="trial-bar-actions">
      <button type="button" class="btn btn-sm" data-back>${t("features.goBack")}</button>
      <button type="button" class="btn btn-sm btn-primary" data-keep>${t("features.keep")}</button>
    </span>
  </div>`;
}

async function markSeen(id) {
  try {
    await saveFeature(id);
  } catch (error) {
    showToast(error.message, "err");
  }
}

async function keep(button, id) {
  if (button.getAttribute("aria-busy")) return;
  button.setAttribute("aria-busy", "true");
  try {
    await saveFeature(id, true);
    stopPreview();
    showToast(t("features.kept"));
  } catch (error) {
    // The preview stays open so that the person can press Keep it again.
    button.removeAttribute("aria-busy");
    showToast(t("features.keepFailed", { error: error.message }), "err");
  }
}

function paintBar(id) {
  const holder = barSlot();
  if (!id) {
    holder.innerHTML = "";
    return;
  }
  if (holder.querySelector(".trial-bar")) return;
  holder.innerHTML = barHtml(id);
  holder.querySelector("[data-back]").addEventListener("click", stopPreview);
  holder.querySelector("[data-keep]").addEventListener("click", (event) => void keep(event.currentTarget, id));
  holder.querySelector("[data-back]").focus();
}

/** How much room the narrow layout keeps free for the card; its height changes with the window and the language. */
const cardSizes = new ResizeObserver(([entry]) => {
  const height = entry.target.isConnected ? entry.target.offsetHeight : 0;
  document.documentElement.style.setProperty("--feature-card-space", height ? `${height + 32}px` : "0px");
});

function reserveCardSpace() {
  cardSizes.disconnect();
  const card = cardSlot().querySelector(".trial-card");
  if (card) cardSizes.observe(card);
}

/** Draws the bar while previewing, else one card: a feature highlight, then a trial not yet introduced (only when `canIntroduce`). */
export function paintTrial({ canIntroduce, repaint }) {
  const previewed = previewedFeatureId();
  // A highlight's preview is driven by its panel, not by the preview bar
  paintBar(previewed in HIGHLIGHT_TARGETS ? null : previewed);
  paintCard(canIntroduce && !previewed, repaint);
  reserveCardSpace();
}

function paintCard(canIntroduce, repaint) {
  const holder = cardSlot();
  // An open panel stays, whatever else is going on (its own backup counts as a running job)
  if (openPanelId()) return drawPanel(holder);
  if (canIntroduce) void loadHighlight(repaint);
  const highlight = canIntroduce ? pendingHighlight() : null;
  if (highlight) return drawHighlight(holder, highlight, repaint);
  const next = canIntroduce && !isVisitAnswered() ? knownFeatures().find((feature) => feature.stage === "trial" && !feature.isSeen && !feature.isEnabled) : null;
  if (!next) {
    holder.innerHTML = "";
    return;
  }
  if (holder.querySelector(`[data-card="${next.id}"]`)) return;
  holder.innerHTML = cardHtml(next.id);
  holder.querySelector("[data-later]").addEventListener("click", () => void markSeen(next.id));
  holder.querySelector("[data-preview]").addEventListener("click", () => {
    // Previewing counts as seen: going back must not bring the card up again.
    startPreview(next.id);
    void markSeen(next.id);
  });
}

/** Esc leaves the preview, unless a dialog is open (Esc closes that first). */
export function bindTrialKeys() {
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !document.getElementById("modal-backdrop").classList.contains("hidden")) return;
    if (openPanelId()) closePanel();
    else if (previewedFeatureId()) stopPreview();
    else dismissHighlight(cardSlot());
  }, true);
}
