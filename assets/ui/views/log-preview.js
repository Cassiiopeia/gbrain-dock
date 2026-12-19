// Dashboard card: shows the latest log lines and a button to the full log view.

import { apiFetch, esc, navigateTo } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { logEntryHtml } from "./log-format.js";
import { showFailedBody, skelBody } from "../loader.js";

const PREVIEW_ENTRIES = 5;

export function logPreviewHtml() {
  return `
    <div id="log-preview" class="card" aria-busy="true">
      <div class="card-header">
        <span class="card-title">${t("logPreview.title")}</span>
        <button class="btn btn-icon btn-sm" type="button" data-open-logs aria-label="${t("logPreview.openAll")}" title="${t("logPreview.openAll")}">${icon("arrowRight", { size: 16 })}</button>
      </div>
      <div class="log-preview-body">${skelBody([92, 80, 86], { label: t("logPreview.loading") })}</div>
    </div>`;
}

/** Fills a card built by logPreviewHtml with the latest log lines; a failed read shows Try again and reloads by itself a few times. */
export async function mountLogPreview(card, signal, attempt = 0) {
  if (!card) return;
  if (attempt === 0) card.querySelector("[data-open-logs]")?.addEventListener("click", () => void navigateTo("logs"));
  const body = card.querySelector(".log-preview-body");
  const placeholderHtml = skelBody([92, 80, 86], { label: t("logPreview.loading") });
  try {
    const logPage = await apiFetch(`/api/logs/merged?limit=${PREVIEW_ENTRIES}`, { signal });
    if (!card.isConnected || signal?.aborted) return;
    card.removeAttribute("aria-busy");
    const entries = logPage.entries ?? [];
    body.innerHTML = `<div class="log-list log-list-compact">${entries.length ? entries.map((entry) => logEntryHtml(entry, { compact: true })).join("") : `<div class="muted" style="padding:10px;">${t("logPreview.empty")}</div>`}</div>`;
  } catch (error) {
    if (error.name === "AbortError" || !card.isConnected) return;
    card.removeAttribute("aria-busy");
    showFailedBody(body, error, { signal, attempt, placeholderHtml, load: (next) => mountLogPreview(card, signal, next) });
  }
}
