// Brains view: the brains this PC reads (the local one and team brains), one search over them, and connecting or
// disconnecting a team brain. Member keys of a brain managed from here are in brains-keys.js.

import { isReducedMotion } from "../motion.js";
import { apiFetch, closeModal, esc, openModal, renderCurrentView, showToast, withBusy } from "../core.js";
import { skelCard, emptyCard, errorCard } from "../loader.js";
import { t } from "../i18n.js";
import { dayText, kindChipHtml, openMemoryDetail } from "./memory-detail.js";
import { bindKeys, paintKeys } from "./brains-keys.js";
import { openInviteDialog } from "./invite-dialog.js";
import { browse, browseHtml, closeBrowse, handleBrowseClick, openBrowse } from "./brains-browse.js";
import { icon } from "../icons.js";

export const LOCAL_BRAIN = "local";

/** Kept while the window is open: the query, the brains switched out of the search and the brain whose keys are shown. */
const state = { q: "", skipped: new Set(), brains: [], found: null, searching: false, keysOf: null, isJoinOnly: false };
let request = 0;

const nameOf = (id) => (id === LOCAL_BRAIN ? t("brains.thisPc") : (state.brains.find((brain) => brain.id === id)?.name ?? id));
const searchable = () => [...(state.isJoinOnly ? [] : [LOCAL_BRAIN]), ...state.brains.filter((brain) => brain.enabled).map((brain) => brain.id)];
const chosen = () => searchable().filter((id) => !state.skipped.has(id));

function clearSearch() {
  request++;
  state.searching = false;
  state.found = null;
  closeBrowse();
}

// The sidebar can change the scope before this screen loads the list.
export function searchOnly(id, available = searchable()) {
  state.skipped = new Set(id === null ? [] : available.filter((other) => other !== id));
  clearSearch();
}

function cardHtml(brain) {
  return `
    <div class="card brain-card ${brain.enabled ? "" : "is-off"}">
      <div class="brain-head">
        <span class="brain-name" title="${esc(brain.name)}">${esc(brain.name)}</span>
        <label class="switch"><input type="checkbox" data-toggle="${esc(brain.id)}" ${brain.enabled ? "checked" : ""} aria-label="${esc(t("brains.useInSearch", { name: brain.name }))}"></label>
      </div>
      <div class="brain-url mono muted" title="${esc(brain.url)}">${esc(brain.url)}</div>
      <div class="brain-meta">
        <span class="pill ${brain.enabled ? "pill-ok" : "pill-muted"}">${brain.enabled ? t("brains.on") : t("brains.off")}</span>
        ${brain.hasAdminKey ? `<span class="pill pill-info">${t("brains.manager")}</span>` : ""}
        ${brain.tools && brain.enabled ? `<span class="pill pill-info">${t("brains.inTools")}</span>` : ""}
      </div>
      <div class="row brain-actions">
        ${brain.hasAdminKey ? `<button class="btn btn-sm" type="button" data-invite="${esc(brain.id)}">${t("invite.action")}</button>` : ""}
        ${brain.hasAdminKey ? `<button class="btn btn-sm" type="button" data-keys="${esc(brain.id)}" aria-expanded="${state.keysOf === brain.id}">${t("brains.keys")}</button>` : ""}
        ${brain.enabled ? `<button class="btn btn-sm btn-primary" type="button" data-browse="${esc(brain.id)}">${t("brains.browse")}</button>` : ""}
        ${brain.enabled ? `<button class="btn btn-sm" type="button" data-tools="${esc(brain.id)}">${brain.tools ? t("brains.toolsOff") : t("brains.toolsOn")}</button>` : ""}
        <button class="btn btn-sm btn-ghost" type="button" data-remove="${esc(brain.id)}">${t("brains.disconnect")}</button>
      </div>
    </div>`;
}

function cardsHtml() {
  return `
    <div class="card brain-card">
      <div class="brain-head"><span class="brain-name">${t("brains.thisPc")}</span></div>
      <div class="muted brain-url">${t(state.isJoinOnly ? "brains.noLocalStore" : "brains.thisPcHint")}</div>
      ${state.isJoinOnly ? `<div class="row brain-actions"><a class="btn btn-sm" href="#guide">${t("brains.setUpLocal")}</a></div>` : `<div class="brain-meta"><span class="pill pill-ok">${t("brains.on")}</span></div>`}
    </div>
    ${state.brains.map(cardHtml).join("")}
    <button type="button" class="card brain-card brain-add" data-act="add"><span class="brain-plus">${icon("gbrain", { size: 24 })}</span>${t("brains.connect")}</button>`;
}

function chipsHtml() {
  return searchable()
    .map((id) => `<label class="chip-check"><input type="checkbox" value="${esc(id)}" ${state.skipped.has(id) ? "" : "checked"}>${esc(nameOf(id))}</label>`)
    .join("");
}

function resultsHtml() {
  if (browse.id) return browseHtml();
  if (state.searching) return skelCard(3);
  if (!chosen().length) return emptyCard(t("brains.chooseOne"));
  if (!state.found) return "";
  const failed = state.found.failed
    .map((item) => errorCard(item.error, { title: nameOf(item.brainId), ...(item.code === "server_off" ? { retryLabel: t("dashboardCards.startServer"), retryAttr: 'data-act="start-server"' } : {}) }))
    .join("");
  if (!state.found.hits.length) return failed || emptyCard(t("memory.noMatch"), "nothing-found");
  const rows = state.found.hits
    .map(
      (hit, index) => `
      <button type="button" class="mem-row" data-hit="${index}">
        <span class="mem-head"><span class="pill pill-info">${esc(nameOf(hit.brainId))}</span><span class="mem-title">${esc(hit.title)}</span>${kindChipHtml(hit.kind)}<span class="mem-date muted">${esc(dayText(hit.date))}</span></span>
        <span class="mem-snippet">${esc(hit.snippet || hit.hint)}</span>
      </button>`,
    )
    .join("");
  return `${failed}<div class="card set-card mem-list">${rows}</div>`;
}

function paint(root) {
  root.querySelector("#brain-cards").innerHTML = cardsHtml();
  root.querySelector("#brain-chips").innerHTML = chipsHtml();
  root.querySelector("#brain-results").innerHTML = resultsHtml();
}

async function search(root) {
  clearSearch();
  const mine = request;
  const brains = chosen();
  const results = root.querySelector("#brain-results");
  if (!state.q || !brains.length) {
    results.innerHTML = resultsHtml();
    return;
  }
  state.searching = true;
  results.innerHTML = resultsHtml();
  let found;
  try {
    found = await apiFetch(`/api/brains/search?${new URLSearchParams({ q: state.q, brains: brains.join(",") })}`);
  } catch (error) {
    found = { hits: [], failed: [{ brainId: brains.join(", "), error: error.message }] };
  }
  if (mine !== request || !results.isConnected) return;
  state.found = found;
  state.searching = false;
  results.innerHTML = resultsHtml();
}

// The start call returns before the server listens: search again until this PC answers (30 s at most)
const SERVER_START_TRIES = 15;
const SERVER_START_RETRY_MILLISECONDS = 2000;

async function startServerAndSearch() {
  await change("/api/server/control", { action: "start" });
  // The status change can redraw the view, so the search targets whatever is on screen now; leaving the page ends it
  for (let attempt = 0; attempt < SERVER_START_TRIES && document.querySelector("#brain-results"); attempt++) {
    await search(document);
    if (!state.found?.failed.some((item) => item.code === "server_off")) return;
    await new Promise((resolve) => setTimeout(resolve, SERVER_START_RETRY_MILLISECONDS));
  }
}

function connectDialog() {
  const field = (id, label, type, placeholder, help = "") => `
    <div class="field"><label for="${id}">${label}</label><input id="${id}" class="input" type="${type}" placeholder="${esc(placeholder)}" autocomplete="off">${help ? `<span class="muted">${help}</span>` : ""}</div>`;
  openModal({
    title: t("brains.connect"),
    bodyHtml: `
      ${field("brain-name", t("brains.name"), "text", t("brains.namePlaceholder"))}
      ${field("brain-url", t("brains.address"), "url", "https://brain.example.com")}
      ${field("brain-key", t("brains.accessKey"), "password", "", t("brains.accessKeyHelp"))}
      ${field("brain-admin", t("brains.adminToken"), "password", "", t("brains.adminTokenHelp"))}
      <p class="muted" id="brain-connect-error" role="alert"></p>`,
    footerButtons: [
      { label: t("brains.cancel"), onClick: closeModal },
      {
        label: t("brains.connect"),
        cls: "btn-primary",
        onClick: (event) =>
          withBusy(event.target, async () => {
            const value = (id) => document.getElementById(id).value.trim();
            const note = document.getElementById("brain-connect-error");
            note.textContent = t("brains.checking");
            try {
              await apiFetch("/api/brains", { method: "POST", body: JSON.stringify({ name: value("brain-name"), url: value("brain-url"), key: value("brain-key"), adminKey: value("brain-admin") }) });
            } catch (error) {
              // The dialog stays open with what was typed; the reason is shown in it.
              note.textContent = error.message;
              return;
            }
            closeModal();
            showToast(t("brains.connected"));
            await renderCurrentView();
          }),
      },
    ],
  });
}

async function change(path, body) {
  try {
    await apiFetch(path, { method: "POST", body: JSON.stringify(body) });
  } catch (error) {
    // No caller to report to: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}

function removeDialog(id) {
  openModal({
    title: t("brains.disconnect"),
    bodyHtml: `<p>${esc(t("brains.disconnectBody", { name: nameOf(id) }))}</p>`,
    footerButtons: [
      { label: t("brains.cancel"), onClick: closeModal },
      {
        label: t("brains.disconnect"),
        cls: "btn-danger",
        onClick: (event) =>
          withBusy(event.target, async () => {
            await change("/api/brains/remove", { id });
            if (state.keysOf === id) state.keysOf = null;
            state.found = null;
            closeModal();
            await renderCurrentView();
          }),
      },
    ],
  });
}

const changeHtml = (item) => `
  <li><span class="mono">${esc(item.path)}</span>
    ${item.add.length ? `<span class="muted">+ ${esc(item.add.join(", "))}</span>` : ""}
    ${item.remove.length ? `<span class="muted">− ${esc(item.remove.join(", "))}</span>` : ""}
    ${item.problem ? `<span class="card-error">${esc(item.problem)}</span>` : ""}</li>`;

/** Shows the files before writing them: the access key goes into each AI tool's own settings file. */
async function toolsDialog(id) {
  const on = !state.brains.find((brain) => brain.id === id)?.tools;
  let preview;
  try {
    preview = await apiFetch(`/api/brains/tools?${new URLSearchParams({ id, tools: String(on) })}`);
  } catch (error) {
    // The dialog cannot be drawn without the list; the reason is shown instead.
    return showToast(error.message, "err");
  }
  openModal({
    title: on ? t("brains.toolsOn") : t("brains.toolsOff"),
    bodyHtml: `
      <p>${esc(t(on ? "brains.toolsOnBody" : "brains.toolsOffBody", { name: nameOf(id) }))}</p>
      ${preview.changes.length ? `<ul class="brain-files">${preview.changes.map(changeHtml).join("")}</ul>` : `<p class="muted">${t("brains.toolsNone")}</p>`}`,
    footerButtons: [
      { label: t("brains.cancel"), onClick: closeModal },
      {
        label: t("brains.apply"),
        cls: "btn-primary",
        onClick: (event) =>
          withBusy(event.target, async () => {
            await change("/api/brains/tools", { id, tools: on });
            closeModal();
            showToast(t("brains.toolsDone"));
            await renderCurrentView();
          }),
      },
    ],
  });
}

async function openHit(hit) {
  // A local page opens as in the memory screen; a team page is read from its brain, and the search snippet shows when that fails.
  if (hit.brainId === LOCAL_BRAIN) return void openMemoryDetail({ ...hit, deletable: false }, { onDeleted: () => {} });
  let body = hit.text || hit.snippet || hit.hint;
  let loadError = null;
  try {
    body = (await apiFetch(`/api/brains/page?${new URLSearchParams({ id: hit.brainId, slug: hit.slug, source: hit.sourceId })}`)).text;
  } catch (error) {
    // The snippet from the search is still worth showing, marked as not being the whole page
    loadError = error;
  }
  const notice = loadError ? errorCard(loadError.message, { title: t("brains.summaryOnly"), retryLabel: t("common.retry") }) : "";
  openModal({ title: hit.title, bodyHtml: `${notice}<p class="muted">${esc(nameOf(hit.brainId))}</p><p class="brain-text">${esc(body)}</p>`, footerButtons: [{ label: t("brains.close"), onClick: closeModal }] });
  document.querySelector("#modal-backdrop [data-retry]")?.addEventListener("click", (event) => void withBusy(event.currentTarget, () => openHit(hit)));
}

function bind(root) {
  root.querySelector("#brain-q").addEventListener("input", (event) => {
    state.q = event.target.value;
    clearSearch();
    root.querySelector("#brain-results").innerHTML = resultsHtml();
  });
  root.querySelector("#brain-form").addEventListener("submit", (event) => {
    event.preventDefault();
    state.q = root.querySelector("#brain-q").value.trim();
    void search(root);
  });
  root.querySelector("#brain-chips").addEventListener("change", (event) => {
    if (event.target.checked) state.skipped.delete(event.target.value);
    else state.skipped.add(event.target.value);
    state.q = root.querySelector("#brain-q").value.trim();
    void search(root);
  });
  root.querySelector("#brain-results").addEventListener("click", (event) => {
    const results = event.currentTarget;
    if (handleBrowseClick(event, { paint: () => {
      if (results.isConnected) results.innerHTML = resultsHtml();
    }, openHit })) return;
    const startButton = event.target.closest('[data-act="start-server"]');
    if (startButton) return void withBusy(startButton, startServerAndSearch);
    const row = event.target.closest("[data-hit]");
    if (row) openHit(state.found.hits[Number(row.dataset.hit)]);
  });
  const cards = root.querySelector("#brain-cards");
  cards.addEventListener("change", async (event) => {
    const id = event.target.dataset.toggle;
    if (!id) return;
    event.target.disabled = true;
    await change("/api/brains/enabled", { id, enabled: event.target.checked });
    state.found = null;
    await renderCurrentView();
  });
  cards.addEventListener("click", (event) => {
    if (event.target.closest('[data-act="add"]')) return connectDialog();
    const invite = event.target.closest("[data-invite]");
    if (invite) return void openInviteDialog(state.brains.find((brain) => brain.id === invite.dataset.invite), () => void renderCurrentView());
    const browseButton = event.target.closest("[data-browse]");
    if (browseButton) {
      // The list opens below the search box: bring it into view so the click shows a result
      const results = root.querySelector("#brain-results");
      const brain = state.brains.find((entry) => entry.id === browseButton.dataset.browse);
      void openBrowse(brain, () => {
        if (results.isConnected) results.innerHTML = resultsHtml();
      });
      results.scrollIntoView({ behavior: isReducedMotion() ? "instant" : "smooth", block: "start" });
      return;
    }
    const remove = event.target.closest("[data-remove]");
    if (remove) return removeDialog(remove.dataset.remove);
    const tools = event.target.closest("[data-tools]");
    if (tools) return void toolsDialog(tools.dataset.tools);
    const keys = event.target.closest("[data-keys]");
    if (!keys) return;
    state.keysOf = state.keysOf === keys.dataset.keys ? null : keys.dataset.keys;
    void renderCurrentView();
  });
  bindKeys(root.querySelector("#brain-keys"), () => state.keysOf);
}

export async function renderBrains(root, ctx) {
  const fresh = ctx.frame(`
    <p class="muted mem-intro">${t("brains.intro")}</p>
    <div class="brain-grid" id="brain-cards">${skelCard(2)}</div>
    <div id="brain-keys"></div>
    <form class="card mem-search" id="brain-form" role="search">
      <div class="mem-search-row">
        <input id="brain-q" class="input" type="search" placeholder="${t("brains.searchPlaceholder")}" aria-label="${t("brains.searchPlaceholder")}" value="${esc(state.q)}">
        <button class="btn btn-primary" type="submit">${t("memory.searchButton")}</button>
      </div>
      <div class="chip-row" id="brain-chips" role="group" aria-label="${t("brains.searchIn")}"></div>
    </form>
    <div id="brain-results" aria-live="polite"></div>`);
  if (fresh) bind(root);
  const { brains, isJoinOnly } = await apiFetch("/api/brains");
  if (!ctx.alive) return;
  Object.assign(state, { brains, isJoinOnly });
  if (browse.id && !brains.some((brain) => brain.id === browse.id)) closeBrowse();
  if (!state.brains.some((brain) => brain.id === state.keysOf && brain.hasAdminKey)) state.keysOf = null;
  paint(root);
  void paintKeys(root.querySelector("#brain-keys"), state.keysOf, nameOf(state.keysOf));
  if (state.q && !state.found && !browse.id) await search(root);
}
