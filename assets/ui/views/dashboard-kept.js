// Dashboard of a gbrain used as it is: one card with what that means and what can be done next.

import { esc, navigateTo, productName, renderCurrentView } from "../core.js";
import { t } from "../i18n.js";

const PROBLEM_TEXT = { noGbrain: "keptDashboard.noGbrain", unreadable: "keptDashboard.unreadable" };

function healthyHtml() {
  return `
    <div class="card">
      <div class="card-header"><span class="card-title">${esc(t("keptDashboard.title"))}</span></div>
      <p>${esc(t("keptDashboard.body", { product: productName() }))}</p>
      <p class="muted">${esc(t("keptDashboard.not", { product: productName() }))}</p>
      <div class="row"><button class="btn btn-primary" type="button" data-kept-open="memory">${esc(t("keptDashboard.search"))}</button><button class="btn" type="button" data-kept-open="existing-gbrain">${esc(t("keptDashboard.manage", { product: productName() }))}</button></div>
    </div>`;
}

function brokenHtml(problem) {
  return `
    <div class="card" style="border-color:var(--err);">
      <div class="card-header"><span class="card-title">${esc(t("keptDashboard.brokenTitle"))}</span></div>
      <p>${esc(t(PROBLEM_TEXT[problem]))}</p>
      <div class="row"><button class="btn btn-primary" type="button" data-kept-retry>${esc(t("keptDashboard.retry"))}</button><button class="btn" type="button" data-kept-open="logs">${esc(t("runAdvice.viewLogs"))}</button></div>
    </div>`;
}

/** Draws the card into the frame the dashboard gives. */
export function mountKeptDashboard(ctx, root, keptAsIs) {
  ctx.frame(keptAsIs.problem ? brokenHtml(keptAsIs.problem) : healthyHtml());
  for (const button of root.querySelectorAll("[data-kept-open]")) button.addEventListener("click", () => void navigateTo(button.dataset.keptOpen));
  root.querySelector("[data-kept-retry]")?.addEventListener("click", () => void renderCurrentView());
}
