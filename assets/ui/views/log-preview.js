// Dashboard card: shows the latest log lines and a button to the full log view.

import { apiFetch, esc, navigateTo } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { logEntryHtml } from "./log-format.js";

const PREVIEW_ENTRIES = 5;

export function logPreviewHtml() {
  return `
    <div id="log-preview" class="card" aria-busy="true">
      <div class="card-header">
        <span class="card-title">${t("logPreview.title")}</span>
        <button class="btn btn-icon btn-sm" type="button" data-open-logs aria-label="${t("logPreview.openAll")}" title="${t("logPreview.openAll")}">${icon("arrowRight", { size: 16 })}</button>
      </div>
      <div class="log-preview-body"><span class="sr-only">${t("logPreview.loading")}</span><span class="skel skel-line" style="width:92%"></span><span class="skel skel-line" style="width:80%"></span><span class="skel skel-line" style="width:86%"></span></div>
    </div>`;
}

/** Fills a card built by logPreviewHtml with the latest log lines. */
export async function mountLogPreview(card, signal) {
  if (!card) return;
  card.querySelector("[data-open-logs]")?.addEventListener("click", () => void navigateTo("logs"));
  try {
    const logPage = await apiFetch(`/api/logs/merged?limit=${PREVIEW_ENTRIES}`, { signal });
    if (!card.isConnected || signal?.aborted) return;
    const body = card.querySelector(".log-preview-body");
    card.removeAttribute("aria-busy");
    const entries = logPage.entries ?? [];
    body.innerHTML = `<div class="log-list log-list-compact">${entries.length ? entries.map((entry) => logEntryHtml(entry, { compact: true })).join("") : `<div class="muted" style="padding:10px;">${t("logPreview.empty")}</div>`}</div>`;
  } catch (error) {
    if (error.name === "AbortError" || !card.isConnected) return;
    card.removeAttribute("aria-busy");
    card.querySelector(".log-preview-body").innerHTML = `<div class="muted" style="color:var(--err);">${esc(error.message)}</div>`;
  }
}
