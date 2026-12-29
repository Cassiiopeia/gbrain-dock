import { apiFetch, closeModal, esc, estimateIndexText, features, fmtTime, openModal, renderCurrentView, runAction, showToast, unavailableNote, withBusy } from "../core.js";
import { LOCALE, t } from "../i18n.js";
import { icon } from "../icons.js";
import { skelCard, slot } from "../loader.js";
import { isJustAdded, mountDiscover, noteRegistered, startDiscover, indexAddedFolders } from "./folders-discover.js";
import { countStatuses, leavesOf, statusSectionHtml } from "./folders-status.js";
import { mountNextRun, nextRunSlotHtml } from "./next-run.js";
import { rowHtml, sectionHtml } from "./set-rows.js";
import { actionButton } from "./status-rows.js";
import { mountProgressCard, progressCardHtml, progressSlotHtml } from "./summarize-progress.js";

let pollTimer = null;
let activeFilter = "all";
// Wildcard entries the user expanded or collapsed (path -> open); kept across redraws. Untouched entries open only when they contain errors.
const toggled = new Map();
let lastItems = [];
// List order: "path" (registration order) or "count" (most indexed documents first).
let sortKey = "path";

const STATUS_META = {
  idle: { label: t("folders.statusOk"), cls: "pill-ok", icon: "statusOk" },
  indexing: { label: t("folders.statusIndexing"), cls: "pill-info", icon: "refresh" },
  error: { label: t("folders.statusError"), cls: "pill-err", icon: "statusErr" },
  missing: { label: t("folders.statusMissing"), cls: "pill-muted", icon: "statusStopped" },
};

const FILTERS = [
  ["all", t("folders.filterAll")],
  ["error", t("folders.filterError")],
  ["indexing", t("folders.filterIndexing")],
  ["missing", t("folders.filterMissing")],
];

// Turns a raw indexing error into a sentence that says what to do.
function reasonText(error) {
  if (!error) return "";
  if (/timed out|timeout/i.test(error)) return t("folders.reasonTimeout");
  if (/lock|busy|another process/i.test(error)) return t("folders.busyStore");
  if (/ollama|embedding/i.test(error)) return t("folders.noModel");
  if (/EACCES|permission|ENOENT|not readable/i.test(error)) return t("folders.unreadable");
  return t("folders.importProblem");
}

function folderStatusHtml(folder, { showReason = true } = {}) {
  const meta = STATUS_META[folder.status] ?? STATUS_META.idle;
  const changed = folder.status === "idle" && folder.changed === true;
  const stateText = changed ? t("folders.stateChanged") : folder.status === "idle" && !folder.lastIndexedAt ? t("folders.stateWaiting") : meta.label;
  const hint = !showReason ? "" : folder.status === "missing" ? t("folders.missingHint") : folder.status === "error" ? (folder.isUnreadable ? folder.error : folder.reason ?? reasonText(folder.error)) : "";
  return `<span class="pill ${changed ? "pill-info" : meta.cls}" title="${esc(changed ? t("folders.changedTitle") : folder.error ?? "")}">${icon(changed ? "refresh" : meta.icon, { size: 13, className: `status-icon${folder.status === "indexing" ? " spin" : ""}` })}<span>${stateText}</span></span>${hint ? `<div class="muted folder-reason">${esc(hint)}${folder.error && folder.status === "error" && !folder.isUnreadable && !folder.reason ? `<details><summary>${t("firstRunSessions.details")}</summary><pre>${esc(folder.error)}</pre></details>` : ""}</div>` : ""}${leftOutHtml(folder.wildcard === false ? folder.folders?.[0] : folder)}`;
}

function leftOutHtml(folder) {
  const pages = folder?.leftOutPages;
  if (!pages) return "";
  const key = pages.isPartial ? "folders.leftOutPagesAtLeast" : "folders.leftOutPages";
  return `<div class="muted folder-reason">${esc(t(key, { count: pages.count }))}<details><summary>${t("firstRunSessions.details")}</summary><pre>${esc(pages.paths.join("\n"))}</pre></details></div>`;
}

function countText(folder) {
  const counts = folder.counts ?? (!folder.wildcard && folder.folders?.[0]?.counts);
  const summary = counts ? `<div class="muted">${esc(t("folders.results", counts))}</div>` : "";
  return folder.docCount === null || folder.docCount === undefined ? "-" : t("folders.docCount", { count: esc(folder.docCount) }) + summary;
}

function timeText(folder) {
  return esc(folder.lastIndexedAt ? fmtTime(folder.lastIndexedAt) : t("folders.notIndexedYet"));
}

function folderButtonsHtml(path, { canRemove, canOpen = true, missing = false }) {
  const ingestable = features.ingest && !missing;
  return `
    <div class="row folder-actions">
      ${actionButton({ iconName: "refresh", ariaLabel: `${t("folders.indexNow")} · ${path}`, cls: `folder-ingest ${ingestable ? "" : "is-off"}`, attrs: `data-path="${esc(path)}" ${ingestable ? "" : "disabled"}` })}
      ${canOpen && !missing ? actionButton({ iconName: "external", ariaLabel: `${t("folders.openFolder")} · ${path}`, cls: "folder-open", attrs: `data-path="${esc(path)}"` }) : ""}
      ${canRemove ? actionButton({ iconName: "trash", ariaLabel: `${t("folders.removeFromList")} · ${path}`, cls: "btn-danger folder-del", attrs: `data-path="${esc(path)}"` }) : ""}
    </div>`;
}

function matchesFilter(folder) {
  return activeFilter === "all" || folder.status === activeFilter;
}

// Path up to the wildcard; omitted in subfolder rows.
function wildcardPrefix(folder) {
  const star = folder.path.indexOf("*");
  return star < 0 ? "" : folder.path.slice(0, star);
}

function subfolderRowsHtml(folder) {
  if (!folder.wildcard) return "";
  if (!folder.folders.length) return `<tr><td colspan="5" class="muted sub-path">${t("folders.noWildcardMatch")}</td></tr>`;
  return folder.folders
    .filter(matchesFilter)
    .map(
      (sub) => `
      <tr class="sub-row">
        <td class="mono muted sub-path" title="${esc(sub.path)}">${esc(sub.path.startsWith(wildcardPrefix(folder)) ? sub.path.slice(wildcardPrefix(folder).length) : sub.path)}</td>
        <td>${countText(sub)}</td>
        <td class="muted">${timeText(sub)}</td>
        <td>${folderStatusHtml(sub)}</td>
        <td>${folderButtonsHtml(sub.path, { canRemove: false, missing: sub.status === "missing" })}</td>
      </tr>`,
    )
    .join("");
}

function isOpen(folder) {
  return toggled.get(folder.path) ?? (activeFilter !== "all" || folder.folders.some((sub) => sub.status === "error"));
}

function wildcardToggleHtml(folder) {
  const errors = folder.folders.filter((sub) => sub.status === "error").length;
  const open = isOpen(folder);
  const toggleLabel = open ? t("folders.collapseSub") : t("folders.expandSub");
  return `<button type="button" class="btn btn-ghost btn-xs folder-toggle" data-path="${esc(folder.path)}" aria-expanded="${open}" aria-label="${toggleLabel}" title="${toggleLabel}">${icon(open ? "chevronDown" : "chevronRight", { size: 14 })}<span>${t("folders.subCount", { count: folder.folders.length })}</span>${errors ? `<span class="pill pill-err">${t("folders.errorCount", { count: errors })}</span>` : ""}</button>`;
}

// Key for overlap checks: unified slashes, lower case, trailing / dropped, everything from * on cut.
function overlapKey(path) {
  const normal = path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const star = normal.indexOf("*");
  return star < 0 ? normal : normal.slice(0, star).replace(/\/+$/, "");
}

// Registered folders that contain each other (or share subfolders) get indexed twice; builds the note per path.
export function overlapNotes(items) {
  const notes = new Map();
  const add = (path, text) => notes.set(path, [...(notes.get(path) ?? []), text]);
  const keys = items.map((item) => [item, overlapKey(item.path)]);
  for (const [outer, outerKey] of keys) {
    const inner = keys.filter(([other, otherKey]) => other !== outer && otherKey.startsWith(`${outerKey}/`));
    if (inner.length) add(outer.path, t("folders.overlapContains", { count: inner.length }));
  }
  const owner = new Map();
  for (const item of items) {
    for (const leaf of leavesOf(item)) {
      const key = overlapKey(leaf.path);
      if (owner.has(key) && owner.get(key) !== item.path) add(item.path, t("folders.overlapWith", { path: leaf.path.slice(0, 60), other: owner.get(key) }));
      else owner.set(key, item.path);
    }
  }
  return notes;
}

function sortedItems(items) {
  if (sortKey !== "count") return items;
  const byCount = (a, b) => (b.docCount ?? -1) - (a.docCount ?? -1);
  return [...items].sort(byCount).map((item) => (item.wildcard ? { ...item, folders: [...item.folders].sort(byCount) } : item));
}

function overlapBadgeHtml(path, notes) {
  const found = notes.get(path);
  if (!found?.length) return "";
  return `<div class="folder-overlap" title="${esc(found.join("\n"))}">${icon("statusWarn", { size: 13, className: "status-icon" })}<span>${t("folders.overlapBadge", { count: found.length })}</span></div>`;
}

function folderRowsHtml(folders, notes) {
  if (!folders.length) return `<tr><td colspan="5" class="muted">${t("folders.noFolders")}</td></tr>`;
  return folders
    .filter((folder) => activeFilter === "all" || leavesOf(folder).some(matchesFilter))
    .map((folder) => {
      const showChildren = folder.wildcard && isOpen(folder);
      return `
      <tr class="${isJustAdded(folder.path) ? "row-new" : ""}">
        <td class="mono folder-path">${esc(folder.path)}${folder.isDefault ? ` <span class="pill pill-ok">${t("folders.defaultBadge")}</span>` : ""}
          <div class="muted">source: ${esc(folder.source)} · ${esc((folder.extensions ?? []).join(", "))}</div>
          ${overlapBadgeHtml(folder.path, notes)}
          ${folder.wildcard && folder.folders.length ? wildcardToggleHtml(folder) : ""}
        </td>
        <td>${countText(folder)}</td>
        <td class="muted">${timeText(folder)}</td>
        <td>${folderStatusHtml(folder, { showReason: !(folder.wildcard && folder.folders.length) })}</td>
        <td>${folderButtonsHtml(folder.path, { canRemove: true, canOpen: !folder.wildcard, missing: folder.status === "missing" })}</td>
      </tr>${showChildren ? subfolderRowsHtml(folder) : ""}`;
    })
    .join("");
}

function summaryBarHtml(items) {
  const counts = countStatuses(items);
  const chips = FILTERS.filter(([key]) => key === "all" || counts[key] > 0 || activeFilter === key)
    .map(([key, label]) => `<button type="button" class="chip-filter${activeFilter === key ? " is-active" : ""}" data-filter="${key}" aria-pressed="${activeFilter === key}">${label} ${counts[key]}</button>`)
    .join("");
  return `<div class="folder-summary"><div class="chip-row" role="group" aria-label="${t("folders.statusFilter")}">${chips}</div></div>`;
}

function drawFolders(items, element, root, signal) {
  lastItems = items;
  element.innerHTML = `
    ${summaryBarHtml(items)}
    <div class="card table-wrap">
      <table class="table folder-table">
        <thead>
          <tr><th>${t("folders.colPath")}</th><th><button type="button" class="th-sort${sortKey === "count" ? " is-active" : ""}" data-sort="count" aria-pressed="${sortKey === "count"}" title="${t("folders.sortByCount")}">${t("folders.colCount")} ${icon("chevronDown", { size: 12 })}</button></th><th>${t("folders.colLastIndexed")}</th><th>${t("folders.colStatus")}</th><th>${t("folders.colActions")}</th></tr>
        </thead>
        <tbody>
          ${folderRowsHtml(sortedItems(items), overlapNotes(items))}
        </tbody>
      </table>
    </div>`;
  bindFolderRows(root, signal);
  element.querySelectorAll("[data-filter]").forEach((chip) =>
    chip.addEventListener("click", () => {
      activeFilter = chip.dataset.filter;
      drawFolders(lastItems, element, root, signal);
    }),
  );
  element.querySelectorAll("[data-sort]").forEach((header) =>
    header.addEventListener("click", () => {
      sortKey = sortKey === "count" ? "path" : "count";
      drawFolders(lastItems, element, root, signal);
    }),
  );
  element.querySelectorAll(".folder-toggle").forEach((toggle) =>
    toggle.addEventListener("click", () => {
      const folder = lastItems.find((item) => item.path === toggle.dataset.path);
      toggled.set(folder.path, !isOpen(folder));
      drawFolders(lastItems, element, root, signal);
    }),
  );
}

// Notice after adding a folder: for large folders, estimates how long the first index takes (does not block).
function addedMessage(folders, path) {
  const key = path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const added = Array.isArray(folders) ? folders.find((folder) => folder.path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === key) : null;
  const estimate = added && added.docCount > 500 ? t("folders.addedEstimate", { count: added.docCount.toLocaleString(LOCALE), estimate: estimateIndexText(added.docCount) }) : "";
  return t("folders.added", { estimate });
}

// Index now: shows the progress card at once and follows an existing run if one is already going.
async function runIndex(root, button, signal, body = {}) {
  button.disabled = true;
  const card = root.querySelector("#idx-progress");
  card.innerHTML = progressCardHtml(null, "index");
  try {
    await apiFetch("/api/folders/ingest", { method: "POST", body: JSON.stringify(body) });
  } catch (error) {
    showToast(error.message, "err");
    if (error.code !== "already_running") {
      card.innerHTML = "";
      button.disabled = false;
      return;
    }
  }
  await mountProgressCard(card, signal, { scope: "index", starting: true });
  await renderCurrentView();
}

function hasConfirmedInternalFolderFolder(message, onContinue) {
  openModal({
    title: t("folders.internalTitle"),
    bodyHtml: `<p>${esc(message)}</p>`,
    footerButtons: [
      { label: t("folders.internalCancel"), onClick: closeModal },
      {
        label: t("folders.internalContinue"),
        cls: "btn-primary",
        onClick: () => {
          closeModal();
          void onContinue();
        },
      },
    ],
  });
}

function bindFolderForm(root, signal) {
  const form = document.getElementById("folder-add-form");
  const input = document.getElementById("folder-path-input");
  const toggle = document.getElementById("folder-add-toggle");
  toggle.addEventListener("click", () => {
    form.hidden = !form.hidden;
    toggle.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) input.focus();
  });
  document.getElementById("discover-start").addEventListener("click", (event) => void withBusy(event.currentTarget, startDiscover));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const trimmed = input.value.trim();
    if (!trimmed) {
      showToast(t("folders.enterPath"), "err");
      input.focus();
      return;
    }
    await withBusy(form.querySelector('button[type="submit"]'), () => addTypedFolder(trimmed, false));
  });
  // Own data of GBrain or a tool is added only after the user says yes (hasConfirmedInternalFolder)
  const addTypedFolder = (path, hasConfirmedInternalFolder) =>
    runAction("/api/folders", {
      body: JSON.stringify({ path, hasConfirmedInternalFolder }),
      successMessage: (folders) => addedMessage(folders, path),
      onSuccess: () => {
        input.value = "";
        form.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
        void indexAddedFolders();
      },
      onError: (error) => {
        if (error.code !== "confirm_internal") return false;
        hasConfirmedInternalFolderFolder(error.message, () => addTypedFolder(path, true));
        return true;
      },
    });
  const run = document.getElementById("ingest-all");
  run.addEventListener("click", () => void runIndex(root, run, signal));
}

function bindFolderRows(root, signal) {

  // Followed like "index all": a refused start shows the run that is going
  root.querySelectorAll(".folder-ingest").forEach((button) => button.addEventListener("click", () => void runIndex(root, button, signal, { path: button.dataset.path })));

  root.querySelectorAll(".folder-open").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, async () => {
        try {
          await apiFetch("/api/folders/open", { method: "POST", body: JSON.stringify({ path: button.dataset.path }) });
        } catch (error) {
          // Event handlers have no caller to report to: the toast is the user-visible failure.
          showToast(error.message, "err");
        }
      }),
    ),
  );

  root.querySelectorAll(".folder-del").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, () =>
        runAction("/api/folders", { method: "DELETE", body: JSON.stringify({ path: button.dataset.path }), successMessage: t("folders.removed") }),
      ),
    ),
  );
}

function runSectionHtml() {
  const button = `<button id="ingest-all" class="btn btn-primary" type="button" data-run-start ${features.ingest ? "" : "disabled"}>${icon("refresh", { size: 14 })}<span>${t("folders.indexNow")}</span></button>`;
  return sectionHtml({ title: t("folders.indexNow") }, [rowHtml({ label: t("folders.indexChangedLabel"), help: t("folders.indexChangedHelp"), control: button })]);
}

function foldersSectionHtml() {
  return `
    <section class="set-section" aria-labelledby="idx-folders-title">
      <h3 class="set-heading" id="idx-folders-title">${t("folders.heading")}<span class="set-heading-actions">
        <button id="discover-start" class="btn btn-sm" type="button">${t("folders.findSuggested")}</button>
        <button id="folder-add-toggle" class="btn btn-sm" type="button" aria-expanded="false" aria-controls="folder-add-form">${t("folders.addFolder")}</button>
      </span></h3>
      <div id="discover-root"></div>
      <form id="folder-add-form" class="card folder-add" hidden>
        <div class="row">
          <input id="folder-path-input" class="input" style="flex:1;" placeholder="${t("folders.pathPlaceholder")}" aria-label="${t("folders.pathLabel")}" />
          <button class="btn btn-primary" type="submit">${t("folders.add")}</button>
        </div>
        <div class="muted">${t("folders.wildcardHelp")}</div>
      </form>
      ${slot("folder-rows", "")}
    </section>`;
}

export async function renderFolders(root, ctx) {
  const isNew = ctx.frame(`
    ${nextRunSlotHtml()}
    <div id="idx-sec-status" data-section>${slot("folders-status", skelCard(4))}</div>
    <div class="sec-group" id="idx-sec-run" data-section>
      ${runSectionHtml()}
      ${features.ingest ? "" : unavailableNote(t("folders.ingestFeature"))}
      ${progressSlotHtml("idx-progress")}
    </div>
    <div id="idx-sec-folders" data-section>${foldersSectionHtml()}</div>
  `);
  if (isNew) bindFolderForm(root, ctx.signal);
  void mountDiscover(root.querySelector("#discover-root"));
  void mountNextRun(root.querySelector("#next-run"), ctx.signal, { isForDocuments: true });
  void mountProgressCard(root.querySelector("#idx-progress"), ctx.signal, { scope: "index" });

  const folders = await ctx.card(root.querySelector("#folders-status"), {
    key: "folders:list",
    label: t("folders.cardLabel"),
    load: (signal) => apiFetch("/api/folders", { signal }),
    render: (items, element) => {
      element.innerHTML = statusSectionHtml(items);
      const list = root.querySelector("#folder-rows");
      drawFolders(items, list, root, ctx.signal);
      noteRegistered(items.length);
    },
  });
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (folders?.some((folder) => folder.status === "indexing")) {
    pollTimer = setTimeout(() => {
      if (root.querySelector(".folder-ingest")) void renderCurrentView();
    }, 2000);
  }
}
