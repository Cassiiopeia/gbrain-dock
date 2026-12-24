// "Find suggested folders" card of the folder screen: starts the discovery job, shows its progress and the proposals, adds the
// ticked folders. Nothing is registered until the user ticks folders and presses the add button. The card sits above
// the registered list; it is a one-line summary when collapsed (the state is remembered) and opens by itself while a
// search runs.

import { apiFetch, renderCurrentView, showToast, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { bodyHtml, isRunning, privacyHtml, summaryHtml } from "./folders-discover-view.js";

const POLL_MS = 700;
const AUTOSTART_KEY = "gbrain-dock-discover-autostart";
const DISMISS_KEY = "gbrain-dock-discover-prompt-dismissed";
const COLLAPSED_KEY = "gbrain-dock-discover-collapsed";
const HIGHLIGHT_MS = 3000;

let host = null;
let view = null;
let checked = new Set();
let touched = new Set();
let useSource = false;
let timer = null;
let registered = null;
let collapsed = null;
const justAdded = new Set();

/** true for a folder entry the user just added (the list highlights its row for a moment). */
export function isJustAdded(path) {
  return justAdded.has(path.toLowerCase());
}

function storedCollapsed() {
  const stored = localStorage.getItem(COLLAPSED_KEY);
  return stored === null ? null : stored === "1";
}

/** The folder list reports how many folders are registered: that decides the default (open when none, one line when some). */
export function noteRegistered(count) {
  registered = count;
  if (collapsed === null) collapsed = storedCollapsed() ?? count > 0;
  render();
}

function render() {
  if (!host?.isConnected) return;
  const running = view && isRunning(view.status);
  if (collapsed === null || !view || view.status === "idle") {
    host.innerHTML = "";
    return;
  }
  const state = { view, checked, useSource, registered, now: Date.now() };
  host.innerHTML = `
    <div class="card discover-card" id="discover-card">
      <div class="card-header">
        <div class="row">
          <button class="btn btn-sm discover-toggle" type="button" data-act="toggle" aria-expanded="${collapsed ? "false" : "true"}" aria-controls="discover-body" title="${collapsed ? t("foldersDiscover.expand") : t("foldersDiscover.collapse")}">${icon(collapsed ? "chevronRight" : "chevronDown")}</button>
          <div>
            <div class="card-title">${t("foldersDiscover.cardTitle")}</div>
            ${collapsed ? summaryHtml(state) : `<div class="muted">${t("foldersDiscover.onlyChosenAdded")}</div>`}
          </div>
        </div>
      </div>
      <div id="discover-body" ${collapsed ? "hidden" : ""}>
        ${collapsed ? "" : bodyHtml(state)}
        ${collapsed ? "" : privacyHtml(view)}
      </div>
    </div>`;
}

/** Ticks follow the recommendation of the latest result until the user changes a box. */
function absorb(next) {
  view = next;
  for (const candidate of next.candidates) {
    if (touched.has(candidate.path)) continue;
    if (candidate.recommend) checked.add(candidate.path);
    else checked.delete(candidate.path);
  }
}

function stopPolling() {
  clearTimeout(timer);
  timer = null;
}

function schedulePoll() {
  stopPolling();
  if (view && isRunning(view.status)) timer = setTimeout(poll, POLL_MS);
}

async function poll() {
  timer = null;
  if (!host?.isConnected) return;
  try {
    absorb(await apiFetch("/api/folders/discover"));
  } catch (error) {
    // A failed poll ends the progress display; the toast says why and the button starts again.
    showToast(error.message, "err");
    view = { ...view, status: "failed", error: error.message };
  }
  render();
  schedulePoll();
}

async function start() {
  checked = new Set();
  touched = new Set();
  collapsed = false;
  try {
    absorb(await apiFetch("/api/folders/discover", { method: "POST", body: JSON.stringify({ ai: true }) }));
  } catch (error) {
    showToast(error.message, "err");
  }
  render();
  schedulePoll();
}

async function retryAi() {
  try {
    absorb(await apiFetch("/api/folders/discover/retry-ai", { method: "POST", body: "{}" }));
  } catch (error) {
    showToast(error.message, "err");
  }
  render();
  schedulePoll();
}

async function cancel() {
  stopPolling();
  try {
    absorb(await apiFetch("/api/folders/discover", { method: "DELETE", body: "{}" }));
  } catch (error) {
    showToast(error.message, "err");
  }
  render();
}

/** A folder just added is indexed right away, or once the run already going ends. Then the screen shows the progress. */
export async function indexAddedFolders() {
  try {
    await apiFetch("/api/folders/ingest", { method: "POST", body: JSON.stringify({ isWhenFree: true }) });
  } catch (error) {
    showToast(error.message, "err");
  }
  await renderCurrentView();
}

async function addChecked() {
  const items = view.candidates.filter((candidate) => checked.has(candidate.path)).map((candidate) => ({ path: candidate.path, ...(useSource ? { source: candidate.sourceName } : {}) }));
  if (!items.length) return;
  try {
    const result = await apiFetch("/api/folders/add-many", { method: "POST", body: JSON.stringify({ items }) });
    const addedKeys = new Set(result.added.map((path) => path.toLowerCase()));
    view = { ...view, candidates: view.candidates.filter((candidate) => !addedKeys.has(candidate.path.toLowerCase())) };
    for (const path of [...checked]) if (addedKeys.has(path.toLowerCase())) checked.delete(path);
    for (const key of addedKeys) justAdded.add(key);
    setTimeout(() => justAdded.clear(), HIGHLIGHT_MS);
    registered = result.folders.length;
    collapsed = true;
    const skippedNote = result.skipped.length ? t("foldersDiscover.skippedNote", { count: result.skipped.length, reasons: result.skipped.map((item) => item.reason).join(" / ") }) : "";
    showToast(t("foldersDiscover.addedToast", { count: result.added.length, skipped: skippedNote }));
    render();
    if (result.added.length) await indexAddedFolders();
    else await renderCurrentView();
  } catch (error) {
    showToast(error.message, "err");
  }
}

function bind() {
  host.addEventListener("click", (event) => {
    const button = event.target.closest("[data-act]");
    if (!button) return;
    const act = button.dataset.act;
    if (act === "cancel") void cancel();
    else if (act === "retry-ai") void retryAi();
    else if (act === "add") void withBusy(button, addChecked);
    else if (act === "toggle") {
      collapsed = !collapsed;
      localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
      render();
    } else if (act === "select-recommended") {
      checked = new Set(view.candidates.filter((candidate) => candidate.recommend).map((candidate) => candidate.path));
      touched = new Set(view.candidates.map((candidate) => candidate.path));
      render();
    } else if (act === "clear") {
      checked = new Set();
      touched = new Set(view.candidates.map((candidate) => candidate.path));
      render();
    }
  });
  host.addEventListener("change", (event) => {
    const input = event.target;
    if (input.dataset.path) {
      touched.add(input.dataset.path);
      if (input.checked) checked.add(input.dataset.path);
      else checked.delete(input.dataset.path);
      render();
    }
    else if (input.dataset.opt === "source") useSource = input.checked;
  });
}

/** Draws the discovery card into `container`; coming back to the folder screen keeps the running job and the ticked boxes. */
export async function mountDiscover(container) {
  const first = host !== container;
  host = container;
  if (first) {
    stopPolling();
    bind();
  }
  render();
  if (!first) return;
  try {
    const current = await apiFetch("/api/folders/discover");
    if (current.status !== "idle") absorb(current);
  } catch {
    // Without the discovery service (older engine) the card still offers the button, which reports the error.
  }
  if (view && isRunning(view.status)) collapsed = false;
  render();
  if (sessionStorage.getItem(AUTOSTART_KEY) === "1") {
    sessionStorage.removeItem(AUTOSTART_KEY);
    await start();
  } else schedulePoll();
}

/** Opens the folder screen and starts the discovery there (the user asked for it by pressing the prompt's button). */
export function startDiscover() {
  if (view && isRunning(view.status)) return Promise.resolve();
  return start();
}

export function goDiscover() {
  sessionStorage.setItem(AUTOSTART_KEY, "1");
  document.querySelector('.nav-item[data-view="folders"]')?.click();
}

export function discoverPromptHtml(action) {
  return `
      <div class="discover-prompt">
        <span>${t("foldersDiscover.promptText")}</span>
        <span class="discover-prompt-actions">
          <button class="btn btn-sm btn-primary" type="button" ${action}="discover">${t("foldersDiscover.findFolders")}</button>
          ${action === "data-act" ? `<button class="btn btn-sm" type="button" data-act="discover-later">${t("foldersDiscover.later")}</button>` : ""}
        </span>
      </div>`;
}

/** Dashboard: a one-line, dismissible offer shown while the user has only the default folder (or none). */
export async function mountDiscoverPrompt(container, signal) {
  if (localStorage.getItem(DISMISS_KEY) === "1") return;
  try {
    const folders = await apiFetch("/api/folders", { signal });
    if (folders.some((folder) => !folder.isDefault)) return;
  } catch {
    // The offer is optional; without the folder list it is simply not shown.
    return;
  }
  if (!container.isConnected) return;
  container.innerHTML = discoverPromptHtml("data-act");
  container.addEventListener("click", (event) => {
    const button = event.target.closest("[data-act]");
    if (!button) return;
    if (button.dataset.act === "discover") goDiscover();
    else {
      localStorage.setItem(DISMISS_KEY, "1");
      container.innerHTML = "";
    }
  }, { signal });
}
