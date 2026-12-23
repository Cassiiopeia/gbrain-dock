// The search choice card: where the search index is made (this PC, another computer's Ollama, words only), shown with what this PC
// recommends and why. The model list and the storage options stay behind "Advanced options". One card for the first
// setup, the guide and Settings; the screen keeps the selection, this file draws it and reads the clicks.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";
import { formatSize } from "./first-setup-existing.js";

export const loadEmbeddingChoice = (signal) => apiFetch("/api/setup/embedding", { signal });
export const saveEmbeddingChoice = (selection) => apiFetch("/api/setup/embedding", { method: "POST", body: JSON.stringify(selection) });

const SOURCES = ["local-ollama", "remote-ollama", "none"];
const SOURCE_COPY = { "local-ollama": "embedding.source.local", "remote-ollama": "embedding.source.remote", none: "embedding.source.none" };
const SOURCE_HELP_COPY = { "local-ollama": "embedding.source.localHelp", "remote-ollama": "embedding.source.remoteHelp", none: "embedding.source.noneHelp" };
const STORAGE_COPY = { pglite: "embedding.storage.pglite", "local-postgres": "embedding.storage.localPostgres", "external-postgres": "embedding.storage.externalPostgres" };

/** The source the rules recommend as a choice on this card ("server": a team server embeds, so nothing runs on this PC). */
const recommendedSource = (view) => (view.recommendation.source === "server" ? "none" : view.recommendation.source);

/** Where the card starts: the saved choice once the knowledge store exists, else what this PC recommends. */
export function startingSelection(view) {
  if (view.hasBrain) return { source: view.current.source, modelId: view.current.modelId, ollamaUrl: view.current.ollamaUrl };
  return { source: recommendedSource(view), modelId: view.recommendation.modelId, ollamaUrl: view.current.source === "remote-ollama" ? view.current.ollamaUrl : "" };
}

const recommendedPill = () => `<span class="pill pill-info">${t("embedding.recommended")}</span>`;

function sourceHtml(view, selection, source) {
  const isRecommended = source === recommendedSource(view);
  const help = isRecommended ? view.recommendation.reason : t(SOURCE_HELP_COPY[source]);
  const url = source === "remote-ollama"
    ? `<span class="emb-url" ${selection.source === source ? "" : "hidden"}><input class="input" type="text" inputmode="url" autocomplete="off" spellcheck="false" data-embedding-url value="${esc(selection.ollamaUrl)}" placeholder="${esc(t("embedding.ollamaUrl"))}" aria-label="${esc(t("embedding.ollamaUrl"))}"></span>`
    : "";
  return `<label class="emb-option ${selection.source === source ? "is-selected" : ""}">
      <input type="radio" name="embedding-source" value="${source}" ${selection.source === source ? "checked" : ""}>
      <span class="emb-text"><span class="emb-title"><b>${t(SOURCE_COPY[source])}</b>${isRecommended ? recommendedPill() : ""}</span><small>${esc(help)}</small>${url}</span>
    </label>`;
}

function modelHtml(view, selection, model) {
  const language = model.languages === "english" ? t("embedding.lang.english") : t("embedding.lang.multilingual");
  return `<label class="emb-model ${selection.modelId === model.id ? "is-selected" : ""}">
      <input type="radio" name="embedding-model" value="${esc(model.id)}" ${selection.modelId === model.id ? "checked" : ""} ${selection.source === "none" ? "disabled" : ""}>
      <span class="emb-text"><span class="emb-title"><b>${esc(model.id)}</b>${model.isRecommended ? recommendedPill() : ""}</span>
      <small>${esc(t("embedding.modelFacts", { language, size: formatSize(model.bytes), count: model.dimensions }))}</small></span>
    </label>`;
}

function storageHtml(view) {
  const unavailableText = t(view.storage.canMoveLater ? "embedding.storage.moveLater" : "embedding.storage.notAvailable");
  const rows = view.storage.options.map((option) => {
    const note = option.isSelectable ? "" : `<span class="pill pill-muted">${esc(unavailableText)}</span>`;
    const recommended = option.id === view.storage.recommended ? recommendedPill() : "";
    return `<label class="emb-model ${option.isSelectable ? "is-selected" : "is-unavailable"}">
        <input type="radio" name="embedding-storage" ${option.isSelectable ? "checked" : "disabled"}>
        <span class="emb-text"><span class="emb-title"><b>${t(STORAGE_COPY[option.id])}</b>${recommended}${note}</span></span>
      </label>`;
  });
  return `<h4 class="emb-subtitle">${t("embedding.storage.title")}</h4><p class="muted">${esc(view.storage.reason)}</p>${rows.join("")}`;
}

/** The card for `view`; `selection` is { source, modelId, ollamaUrl } and changes as the person clicks. */
export function embeddingChoiceHtml(view, selection) {
  const note = view.hasBrain ? `<p class="muted emb-note">${t("embedding.changeNote")}</p>` : "";
  return `<div class="emb" data-embedding>
      <div class="emb-options" role="radiogroup" aria-label="${esc(t("embedding.title"))}">${SOURCES.map((source) => sourceHtml(view, selection, source)).join("")}</div>
      ${note}
      <details class="guide-more emb-advanced"><summary>${t("embedding.advanced")}</summary>
        <div class="emb-advanced-body">
          <h4 class="emb-subtitle">${t("embedding.model")}</h4>
          <div class="emb-models" role="radiogroup" aria-label="${esc(t("embedding.model"))}">${view.models.map((model) => modelHtml(view, selection, model)).join("")}</div>
          ${storageHtml(view)}
        </div>
      </details>
    </div>`;
}

/** The one line a row shows: the choice (the reason is on the option itself). */
export function selectionSummary(view, selection) {
  return t(SOURCE_COPY[selection.source]);
}

/** Reads a change of the card into `selection` and redraws only what the change touches (the focus stays where it is). Returns true when the event was the card's. */
export function applyEmbeddingEvent(event, host, selection) {
  const { target } = event;
  if (!target.closest?.("[data-embedding]")) return false;
  if (target.matches("[data-embedding-url]")) {
    selection.ollamaUrl = target.value.trim();
    return true;
  }
  if (target.name === "embedding-source") selection.source = target.value;
  else if (target.name === "embedding-model") selection.modelId = target.value;
  else return true;
  for (const option of host.querySelectorAll(".emb-option")) option.classList.toggle("is-selected", option.querySelector("input").checked);
  for (const model of host.querySelectorAll("[name=embedding-model]")) {
    model.closest(".emb-model").classList.toggle("is-selected", model.checked);
    model.disabled = selection.source === "none";
  }
  host.querySelector(".emb-url")?.toggleAttribute("hidden", selection.source !== "remote-ollama");
  return true;
}

/** A selection ready to send, or the sentence that says what is missing. */
export function checkedSelection(selection) {
  if (selection.source === "remote-ollama" && !/^https?:\/\/[^/]/i.test(selection.ollamaUrl ?? "")) return { error: t("embedding.urlMissing") };
  return { value: { source: selection.source, modelId: selection.modelId, ...(selection.source === "remote-ollama" ? { ollamaUrl: selection.ollamaUrl } : {}) } };
}

/** Where a change in progress stands, as one line; null when none runs or ran. */
export function changeLine(change) {
  if (!change || change.phase === "idle") return null;
  if (change.phase === "failed") return { text: t("embedding.change.failed", { error: change.error ?? "" }), isError: true, isRunning: false };
  if (change.phase === "done") return { text: change.message ?? t("embedding.change.done"), isError: false, isRunning: false };
  if (change.progress) {
    const { done, total, eta } = change.progress;
    const progress = change.phase === "embedding" ? t("embedding.change.embedding", { done: done.toLocaleString(), total: total.toLocaleString() }) : t("embedding.download", { n: Math.floor(100 * done / total) });
    const remaining = eta ? t("embedding.remaining", { n: Math.max(1, Math.ceil((Date.parse(eta) - Date.now()) / 60000)) }) : "";
    return { text: [progress, remaining].filter(Boolean).join(" · "), isError: false, isRunning: true };
  }
  return { text: t(change.phase === "queued" ? "embedding.change.queued" : "embedding.change.switching"), isError: false, isRunning: true };
}
