// First-run step 3: shows recommended folders found on this PC as a checklist and indexes the chosen ones.
// Folder discovery and adding use the same APIs as the documents screen. Manual entry stays collapsed.

import { apiFetch, esc, showToast, withBusy } from "../core.js";
import { LOCALE, t } from "../i18n.js";
import { progressBarHtml } from "./flow.js";
import { isRunning } from "./folders-discover-view.js";
import { detailsHtml, rowHtml } from "./set-rows.js";

const POLL_MS = 700;
const PHASE_PCT = { priority: 15, drives: 45, sweep: 78 };
const num = (value) => value.toLocaleString(LOCALE);

function searchingRow(view) {
  const pct = view?.status === "asking_ai" ? 90 : PHASE_PCT[view?.phase] ?? 8;
  const found = view ? t("firstRunDocs.searchProgress", { dirs: num(view.counters.scannedDirs), candidates: num(view.candidates.length) }) : t("firstRunDocs.starting");
  return rowHtml({ label: t("firstRunDocs.searchingLabel"), help: found, extra: `<div class="first-run-bar">${progressBarHtml(pct)}</div>` });
}

function emptyRow(error) {
  const more = error ? `<details class="set-more"><summary class="muted">${t("firstRunDocs.details")}</summary><div class="muted">${esc(error)}</div></details>` : "";
  return rowHtml({
    label: error ? t("firstRunDocs.notFoundLabel") : t("firstRunDocs.noneRecommendedLabel"),
    help: t("firstRunDocs.emptyHelp"),
    control: error ? `<button class="btn btn-sm" type="button" data-act="retry">${t("firstRunDocs.retry")}</button>` : "",
    extra: more,
  });
}

function folderRow(path, checked, { help, count }) {
  const box = `<input class="first-run-check" type="checkbox" data-path="${esc(path)}" ${checked ? "checked" : ""} aria-label="${esc(t("firstRunDocs.addAria", { path }))}">`;
  return rowHtml({ label: path, help, control: `${count === null ? "" : `<span class="set-value">${t("firstRunDocs.fileCount", { count: num(count) })}</span>`}${box}` });
}

/** Each step gets a fresh box: when the step changes, the old box's events and polling end by themselves. */
export function mountDocsStep(outer, { next }) {
  const host = document.createElement("div");
  outer.replaceChildren(host);
  const alive = () => host.isConnected;
  const state = { view: null, checked: new Set(), touched: new Set(), manual: [], error: "" };
  let timer = null;

  host.innerHTML = `
    <section class="set-section first-run-step">
      <h3 class="set-heading">${t("firstRunDocs.heading")}<span class="set-about">${t("firstRunDocs.about")}</span></h3>
      <div class="card set-card" id="fr-docs-rows" aria-live="polite"></div>
      <div class="row first-run-actions">
        <button class="btn btn-primary" type="button" data-act="add" disabled>${t("firstRunDocs.addAndIndex")}</button>
        <button class="btn btn-ghost" type="button" data-act="skip">${t("firstRunDocs.skip")}</button>
      </div>
      ${detailsHtml(t("firstRunDocs.manualEntry"), `<div class="row first-run-manual"><input id="fr-docs-path" class="input" type="text" placeholder="${esc(t("firstRunDocs.pathPlaceholder"))}" aria-label="${esc(t("firstRunDocs.pathAria"))}"><button class="btn btn-sm" type="button" data-act="manual">${t("firstRunDocs.addToList")}</button></div>`)}
    </section>`;

  const recommended = () => (state.view?.candidates ?? []).filter((candidate) => candidate.recommend);

  /** While searching there is no list to pick from yet (a failed search or unusable engine counts as finished). */
  const searching = () => !state.error && (!state.view || isRunning(state.view.status) || state.view.status === "idle");

  function syncAdd() {
    host.querySelector('[data-act="add"]').disabled = searching() || state.checked.size === 0;
  }

  /** Redraws the list: a progress row while searching, otherwise the checklist (or a notice row when empty). */
  function paint() {
    const rows = host.querySelector("#fr-docs-rows");
    const running = searching();
    const list = recommended();
    let html;
    if (running) html = searchingRow(state.view);
    else if (!list.length && !state.manual.length) html = emptyRow(state.error || state.view?.error);
    else {
      const found = list.map((candidate) => folderRow(candidate.path, state.checked.has(candidate.path), { help: candidate.reason, count: candidate.mdCount }));
      const typed = state.manual.map((path) => folderRow(path, state.checked.has(path), { help: t("firstRunDocs.typedFolder"), count: null }));
      html = [...found, ...typed].join("");
    }
    rows.innerHTML = html;
    syncAdd();
  }

  /** Recommended folders start checked until the user touches their box. */
  function absorb(view) {
    state.view = view;
    for (const candidate of view.candidates) if (candidate.recommend && !state.touched.has(candidate.path)) state.checked.add(candidate.path);
  }

  function schedule() {
    clearTimeout(timer);
    if (alive() && state.view && isRunning(state.view.status)) timer = setTimeout(poll, POLL_MS);
  }

  async function poll() {
    if (!alive()) return;
    try {
      absorb(await apiFetch("/api/folders/discover"));
    } catch (error) {
      // A polling failure stops the search and switches to the notice row.
      state.error = error.message;
    }
    if (!alive()) return;
    paint();
    schedule();
  }

  async function begin() {
    state.error = "";
    state.view = null;
    paint();
    try {
      let view = await apiFetch("/api/folders/discover");
      if (view.status === "idle" || view.status === "cancelled" || view.status === "failed") view = await apiFetch("/api/folders/discover", { method: "POST", body: JSON.stringify({ ai: true }) });
      absorb(view);
    } catch (error) {
      // If the engine cannot search, only manual entry and skip remain.
      state.error = error.message;
    }
    if (!alive()) return;
    paint();
    schedule();
  }

  async function addAndIndex() {
    const items = [...state.checked].map((path) => ({ path }));
    const added = await apiFetch("/api/folders/add-many", { method: "POST", body: JSON.stringify({ items }) });
    if (!added.added.length) {
      showToast(added.skipped.map((entry) => entry.reason).join(" / ") || t("firstRunDocs.nothingAdded"), "err");
      return;
    }
    try {
      await apiFetch("/api/folders/ingest", { method: "POST", body: "{}" });
      showToast(t("firstRunDocs.addedAndStarted", { count: added.added.length }));
    } catch (error) {
      // The folders are already added, so move on; indexing can be restarted from the documents screen.
      showToast(t("firstRunDocs.addedOnly", { count: added.added.length, error: error.message }), "err");
    }
    next();
  }

  function addManual() {
    const input = host.querySelector("#fr-docs-path");
    const path = input.value.trim();
    if (!path) return;
    if (!state.manual.includes(path) && !recommended().some((candidate) => candidate.path === path)) state.manual.push(path);
    state.checked.add(path);
    state.touched.add(path);
    input.value = "";
    paint();
  }

  host.addEventListener("click", (event) => {
    const button = event.target.closest("[data-act]");
    if (!button || !alive()) return;
    const act = button.dataset.act;
    if (act === "add") void withBusy(button, () => addAndIndex().catch((error) => showToast(error.message, "err")));
    else if (act === "skip") next();
    else if (act === "retry") void begin();
    else if (act === "manual") addManual();
  });
  host.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.id === "fr-docs-path") {
      event.preventDefault();
      addManual();
    }
  });
  host.addEventListener("change", (event) => {
    const path = event.target.dataset?.path;
    if (path === undefined || !alive()) return;
    state.touched.add(path);
    if (event.target.checked) state.checked.add(path);
    else state.checked.delete(path);
    syncAdd();
  });
  void begin();
}
