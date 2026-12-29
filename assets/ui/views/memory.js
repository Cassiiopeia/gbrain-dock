// Memory view: browse and delete what gbrain holds (work summaries, session transcripts, documents, notes, facts).
// With no query the most recent items are shown. Input, search mode, count and kind survive leaving and returning.

import { apiFetch, esc, showToast } from "../core.js";
import { skelCard, emptyCard, errorCard } from "../loader.js";
import { LOCALE, t } from "../i18n.js";
import { openOrphans } from "./memory-orphans.js";
import { dayText, kindChipHtml, openMemoryDetail } from "./memory-detail.js";

const FILTERS = [["all", t("memory.filterAll")], ["worklog", t("memory.filterWorklog")], ["session", t("memory.filterSession")], ["doc", t("memory.filterDoc")], ["note", t("memory.filterNote")], ["fact", t("memory.filterFact")]];
const MODES = [["meaning", t("memory.modeMeaning")], ["exact", t("memory.modeExact")]];
/** Same as MEMORY_LIMITS on the server. */
const LIMITS = [20, 50, 100, 200];
/** The text under the search field says what is searched: without embeddings a meaning search matches words only. */
const modeHint = () => t(state.mode === "exact" ? "memory.hintExact" : state.isKeywordOnly ? "memory.hintKeyword" : "memory.hintMeaning");

const state = { q: "", filter: "all", mode: "meaning", limit: LIMITS[0], items: [], nextOffset: null, shownQuery: "", shownMode: "meaning", error: "", loaded: false, isKeywordOnly: false };
/** Number of the latest request: late answers to earlier ones are dropped. */
let request = 0;

/** Marks where the query appears (per word for meaning search, the whole input for exact). The text is escaped first, then marker tags are added. */
function highlightHtml(text, q, mode) {
  const words = (mode === "exact" ? [q] : q.split(/\s+/)).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return esc(text);
  return text
    .split(new RegExp(`(${words.join("|")})`, "gi"))
    .map((part, index) => (index % 2 ? `<mark>${esc(part)}</mark>` : esc(part)))
    .join("");
}

export function memoryRowHtml(item, query = "", mode = "meaning") {
  const second = item.snippet ? highlightHtml(item.snippet, query, mode) : esc(item.hint);
  return `
    <button type="button" class="mem-row" data-id="${esc(item.id)}">
      <span class="mem-head"><span class="mem-title">${esc(item.title)}</span>${kindChipHtml(item.kind)}<span class="mem-date muted">${esc(dayText(item.date))}</span></span>
      ${second ? `<span class="mem-snippet">${second}</span>` : ""}
    </button>`;
}

function summaryText() {
  const count = state.items.length.toLocaleString(LOCALE);
  if (state.filter === "fact") return state.shownQuery ? t("memory.summaryFactsMatching", { count }) : t("memory.summaryFactsStored", { count });
  if (!state.shownQuery) return t("memory.summaryRecent", { count });
  return t("memory.summaryResults", { count, mode: state.shownMode === "exact" ? t("memory.modeExact") : t("memory.modeMeaning") });
}

function resultsHtml() {
  if (state.error) return errorCard(state.error, { retryLabel: t("memory.retry"), retryAttr: 'data-act="retry"' });
  if (!state.items.length) return emptyCard(state.shownQuery ? t("memory.noMatch") : t("memory.noItems"), state.shownQuery ? "nothing-found" : "empty-store");
  return `
    <div class="muted mem-count">${esc(summaryText())}</div>
    <div class="card set-card mem-list">${state.items.map((item) => memoryRowHtml(item, state.shownQuery, state.shownMode)).join("")}</div>
    ${state.nextOffset !== null ? `<div class="row mem-more"><button class="btn btn-sm" type="button" data-act="more">${t("memory.loadMore")}</button></div>` : ""}`;
}

async function load(root, { more = false } = {}) {
  if (!more) state.q = root.querySelector("#mem-q").value.trim();
  const mine = ++request;
  const results = root.querySelector("#mem-results");
  results.setAttribute("aria-busy", "true");
  try {
    const params = new URLSearchParams({ q: state.q, filter: state.filter, mode: state.mode, limit: String(state.limit), offset: more ? String(state.nextOffset) : "0" });
    const list = await apiFetch(`/api/memory?${params}`);
    if (mine !== request || !results.isConnected) return;
    const known = new Set(more ? state.items.map((item) => item.id) : []);
    const added = list.items.filter((item) => !known.has(item.id));
    state.items = [...(more ? state.items : []), ...added];
    if (more && !added.length) showToast(t("memory.noMoreFound"));
    state.nextOffset = list.nextOffset;
    state.isKeywordOnly = !!list.isKeywordOnly;
    state.shownQuery = state.q;
    state.shownMode = state.mode;
    state.error = "";
  } catch (error) {
    if (mine !== request || !results.isConnected) return;
    // A run holds the store for a while: that is not a broken server
    const progress = await apiFetch("/api/maintenance/progress").catch(() => null);
    state.error = progress?.isRunning ? t("memory.busy") : error.message;
  }
  state.loaded = true;
  paint(root);
}

function paint(root) {
  const results = root.querySelector("#mem-results");
  root.querySelector("#mem-hint").textContent = modeHint();
  results.innerHTML = resultsHtml();
  results.removeAttribute("aria-busy");
}

function chipsHtml() {
  return FILTERS.map(([value, label]) => `<button type="button" class="chip-filter ${state.filter === value ? "is-active" : ""}" data-filter="${value}" aria-pressed="${state.filter === value}">${esc(label)}</button>`).join("");
}

function modesHtml() {
  return MODES.map(([value, label]) => `<label class="seg"><input type="radio" name="mem-mode" value="${value}" ${state.mode === value ? "checked" : ""}><span>${esc(label)}</span></label>`).join("");
}

function limitsHtml() {
  return LIMITS.map((value) => `<option value="${value}" ${state.limit === value ? "selected" : ""}>${t("memory.perPage", { count: value })}</option>`).join("");
}

/** A deleted item is removed from the list right away (no reload). */
function dropItem(root, item) {
  state.items = state.items.filter((candidate) => candidate.id !== item.id);
  paint(root);
}

/** Puts a search into the memory screen; it runs when the screen opens. */
export function presetMemorySearch(q) {
  Object.assign(state, { q, filter: "all", items: [], nextOffset: null, error: "", loaded: false });
}

export async function renderMemory(root, ctx) {
  const fresh = ctx.frame(`
    <p class="muted mem-intro">${t("memory.intro")}</p>
    <div class="row"><button class="btn btn-sm" type="button" id="mem-orphans">${t("orphans.open")}</button></div>
    <form class="card mem-search" id="mem-form" role="search">
      <div class="mem-search-row">
        <input id="mem-q" class="input" type="search" placeholder="${t("memory.searchPlaceholder")}" aria-label="${t("memory.searchAria")}" value="${esc(state.q)}">
        <button class="btn btn-primary" type="submit">${t("memory.searchButton")}</button>
      </div>
      <div class="mem-options">
        <div class="segmented" id="mem-mode" role="radiogroup" aria-label="${t("memory.modeAria")}">${modesHtml()}</div>
        <select id="mem-limit" class="select" aria-label="${t("memory.limitAria")}">${limitsHtml()}</select>
      </div>
      <p class="muted mem-hint" id="mem-hint">${esc(modeHint())}</p>
    </form>
    <div class="chip-row mem-chips" id="mem-chips" role="group" aria-label="${t("memory.kindAria")}">${chipsHtml()}</div>
    <div id="mem-results" aria-live="polite">${skelCard(4)}</div>`);
  if (fresh) {
    root.querySelector("#mem-q").addEventListener("input", (event) => {
      // A reply for the previous query cannot describe the current field.
      request++;
      state.q = event.target.value;
      state.loaded = false;
      const results = root.querySelector("#mem-results");
      results.removeAttribute("aria-busy");
      results.replaceChildren();
      if (!state.q.trim()) void load(root);
    });
    root.querySelector("#mem-orphans").addEventListener("click", () => void openOrphans({ onChanged: () => void load(root) }));
    root.querySelector("#mem-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void load(root);
    });
    root.querySelector("#mem-mode").addEventListener("change", (event) => {
      state.mode = event.target.value;
      root.querySelector("#mem-hint").textContent = modeHint();
      // Without a query the list is just recent items, so the mode does not matter.
      if (state.q) void load(root);
    });
    root.querySelector("#mem-limit").addEventListener("change", (event) => {
      state.limit = Number(event.target.value);
      void load(root);
    });
    root.querySelector("#mem-chips").addEventListener("click", (event) => {
      const chip = event.target.closest("[data-filter]");
      if (!chip || chip.dataset.filter === state.filter) return;
      state.filter = chip.dataset.filter;
      root.querySelector("#mem-chips").innerHTML = chipsHtml();
      void load(root);
    });
    root.querySelector("#mem-results").addEventListener("click", (event) => {
      const act = event.target.closest("[data-act]")?.dataset.act;
      if (act === "more") return void load(root, { more: true });
      if (act === "retry") return void load(root);
      const row = event.target.closest("[data-id]");
      const item = row && state.items.find((candidate) => candidate.id === row.dataset.id);
      if (item) void openMemoryDetail(item, { onDeleted: (gone) => dropItem(root, gone) });
    });
  }
  // If a list was already loaded, show it first and refresh behind it (no flicker).
  if (state.loaded) paint(root);
  await load(root);
}
