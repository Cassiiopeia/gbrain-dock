// Dashboard of a gbrain used as it is: what that means, the brain's facts, a search and the latest memories.

import { esc, navigateTo, productName, renderCurrentView, withBusy } from "../core.js";
import { LOCALE, t } from "../i18n.js";
import { emptyCard, skelCard, skelLines, slot } from "../loader.js";
import { openMemoryDetail } from "./memory-detail.js";
import { memoryRowHtml, presetMemorySearch } from "./memory.js";

const PROBLEM_TEXT = { noGbrain: "keptDashboard.noGbrain", unreadable: "keptDashboard.unreadable" };

function healthyHtml() {
  return `
    ${slot("kept-alert", "")}
    <div class="card">
      <div class="card-header"><span class="card-title">${esc(t("keptDashboard.title"))}</span></div>
      <p>${esc(t("keptDashboard.body", { product: productName() }))}</p>
      ${slot("kept-facts", skelLines(2))}
      <p class="muted">${esc(t("keptDashboard.not", { product: productName() }))}</p>
      <div class="row"><button class="btn" type="button" data-kept-open="existing-gbrain">${esc(t("keptDashboard.manage", { product: productName() }))}</button></div>
    </div>
    <form class="card mem-search" id="kept-search" role="search">
      <div class="mem-search-row">
        <input class="input" name="q" type="search" placeholder="${esc(t("memory.searchPlaceholder"))}" aria-label="${esc(t("memory.searchAria"))}">
        <button class="btn btn-primary" type="submit">${esc(t("memory.searchButton"))}</button>
      </div>
    </form>
    <div class="muted mem-count">${esc(t("keptDashboard.recent"))}</div>
    ${slot("kept-recent", skelCard(4))}`;
}

function brokenHtml(problem) {
  return `
    ${slot("kept-alert", "")}
    <div class="card" style="border-color:var(--err);">
      <div class="card-header"><span class="card-title">${esc(t("keptDashboard.brokenTitle"))}</span></div>
      <p>${esc(t(PROBLEM_TEXT[problem]))}</p>
      <div class="row"><button class="btn btn-primary" type="button" data-kept-retry>${esc(t("keptDashboard.retry"))}</button><button class="btn" type="button" data-kept-open="logs">${esc(t("runAdvice.viewLogs"))}</button></div>
    </div>`;
}

function factsHtml(home) {
  const pages = home.pages === null ? "" : `<strong>${esc(t("keptDashboard.pages", { count: home.pages.toLocaleString(LOCALE) }))}</strong> · `;
  return `
    <p>${pages}${esc(t(home.isServerOn ? "keptDashboard.serverOn" : "keptDashboard.serverOff"))}</p>
    <p class="muted">${esc(t("keptDashboard.location"))} <span class="mono">${esc(home.brain)}</span></p>`;
}

function renderHome(root, home, element) {
  root.querySelector("#kept-facts").innerHTML = factsHtml(home);
  const rows = home.recent.map((item) => memoryRowHtml(item)).join("");
  element.innerHTML = rows ? `<div class="card set-card mem-list">${rows}</div>` : emptyCard(t(home.isBusy ? "keptDashboard.busy" : "keptDashboard.empty"), home.isBusy ? undefined : "empty-store");
  for (const row of element.querySelectorAll("[data-id]")) {
    const memory = home.recent.find((candidate) => candidate.id === row.dataset.id);
    // Nothing is deleted here; a page that is gone leaves the list on the next read
    row.addEventListener("click", () => void openMemoryDetail(memory, { onDeleted: () => void renderCurrentView() }));
  }
}

function bind(root) {
  for (const button of root.querySelectorAll("[data-kept-open]")) button.addEventListener("click", () => void navigateTo(button.dataset.keptOpen));
  root.querySelector("#kept-search")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = event.target.elements.q.value.trim();
    if (!query) return;
    presetMemorySearch(query);
    void navigateTo("memory");
  });
  const retry = root.querySelector("[data-kept-retry]");
  retry?.addEventListener("click", () =>
    withBusy(retry, async () => {
      retry.textContent = t("keptDashboard.checking");
      await renderCurrentView();
      retry.textContent = t("keptDashboard.retry");
    }),
  );
}

/** Draws the dashboard into the frame the view gives. */
export function mountKeptDashboard(ctx, root, keptAsIs) {
  const problem = keptAsIs?.problem;
  if (ctx.frame(problem ? brokenHtml(problem) : healthyHtml())) bind(root);
  if (problem) return;
  void ctx.card(root.querySelector("#kept-recent"), {
    key: "kept-home",
    label: t("keptDashboard.recent"),
    load: () => ctx.fetch("/api/memory/own"),
    render: (home, element) => renderHome(root, home, element),
    alsoFills: [root.querySelector("#kept-facts")],
  });
}
