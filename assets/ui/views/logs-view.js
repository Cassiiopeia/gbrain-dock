// The log screen: every log of the product in one list by time. The engine merges the files and answers in pages; this screen
// asks for a page at a time while the user scrolls, and for another page of a search that was cut short.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";
import { skelLines, errorCard, scheduleAutoRetry } from "../loader.js";
import { icon } from "../icons.js";
import { exportLogs, logFilesCardHtml, mountLogFilesCard } from "./logs-files.js";
import { mountRunHistory, runHistorySlotHtml } from "./run-history.js";
import { SOURCE_LABELS, logEntryHtml } from "./log-format.js";

const PAGE_SIZE = 100;
/** Rows kept on screen; beyond this the list stops growing and says so. */
const MAX_ROWS = 4000;
const SEEN_KEY = "gbrain-dock-logs-seen";
const RANGES = { "1h": 3_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000 };

/** The filters stay while the user goes to another screen and back. */
const filters = { text: "", sources: new Set(), level: "", range: "all", from: "", to: "", order: "desc" };

/** Marks the logs as seen now: the menu's red dot is about errors after this time. */
export function markLogsSeen() {
  localStorage.setItem(SEEN_KEY, new Date().toISOString());
}

export function lastLogsSeen() {
  return localStorage.getItem(SEEN_KEY);
}

function queryParams(cursor) {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), order: filters.order });
  if (cursor) params.set("cursor", cursor);
  if (filters.text.trim()) params.set("q", filters.text.trim());
  if (filters.sources.size) params.set("sources", [...filters.sources].join(","));
  if (filters.level) params.set("level", filters.level);
  if (filters.range === "custom") {
    if (filters.from) params.set("since", new Date(filters.from).toISOString());
    if (filters.to) params.set("until", new Date(filters.to).toISOString());
  } else if (RANGES[filters.range]) params.set("since", new Date(Date.now() - RANGES[filters.range]).toISOString());
  return params;
}

function filterBarHtml() {
  const sourceChips = Object.entries(SOURCE_LABELS)
    .map(([id, label]) => `<label class="chip-check"><input type="checkbox" data-source="${esc(id)}" ${filters.sources.has(id) ? "checked" : ""}> <span>${esc(label)}</span></label>`)
    .join("");
  const option = (value, label, current) => `<option value="${value}" ${value === current ? "selected" : ""}>${label}</option>`;
  return `
    <div class="card log-filters">
      <div class="log-filter-row">
        <div class="field log-field-grow">
          <label for="log-q">${t("logsView.searchLabel")}</label>
          <input id="log-q" class="input" type="search" placeholder="${t("logsView.searchPlaceholder")}" value="${esc(filters.text)}" autocomplete="off">
        </div>
        <div class="field">
          <label for="log-level">${t("logsView.levelLabel")}</label>
          <select id="log-level" class="select">
            ${option("", t("logsView.levelAll"), filters.level)}${option("INFO", t("logsView.levelInfo"), filters.level)}${option("WARN", t("logsView.levelWarn"), filters.level)}${option("ERROR", t("logsView.levelError"), filters.level)}
          </select>
        </div>
        <div class="field">
          <label for="log-range">${t("logsView.rangeLabel")}</label>
          <select id="log-range" class="select">
            ${option("all", t("logsView.rangeAll"), filters.range)}${option("1h", t("logsView.range1h"), filters.range)}${option("24h", t("logsView.range24h"), filters.range)}${option("7d", t("logsView.range7d"), filters.range)}${option("custom", t("logsView.rangeCustom"), filters.range)}
          </select>
        </div>
        <div class="field">
          <label for="log-order">${t("logsView.orderLabel")}</label>
          <select id="log-order" class="select">${option("desc", t("logsView.orderNewest"), filters.order)}${option("asc", t("logsView.orderOldest"), filters.order)}</select>
        </div>
      </div>
      <div class="log-filter-row log-custom-range ${filters.range === "custom" ? "" : "hidden"}">
        <div class="field"><label for="log-from">${t("logsView.fromLabel")}</label><input id="log-from" class="input" type="datetime-local" value="${esc(filters.from)}"></div>
        <div class="field"><label for="log-to">${t("logsView.toLabel")}</label><input id="log-to" class="input" type="datetime-local" value="${esc(filters.to)}"></div>
      </div>
      <div class="log-filter-row log-source-row" role="group" aria-label="${t("logsView.sourceLabel")}">
        <span class="muted">${t("logsView.sourceLabel")}</span>${sourceChips}
        <span class="muted">${t("logsView.sourceHint")}</span>
      </div>
    </div>`;
}

function listCardHtml() {
  return `
    <div class="card log-results">
      <div class="card-header">
        <div><span class="card-title">${t("logsView.title")}</span> <span id="log-count" class="muted" aria-live="polite"></span></div>
        <div class="row">
          <label class="row log-auto"><input id="log-auto" type="checkbox"> <span class="muted">${t("logsView.autoRefresh")}</span></label>
          <button id="log-export" class="btn btn-primary btn-sm" type="button" title="${t("logsView.exportTitle")}">${icon("download", { size: 14 })}<span>${t("logsView.exportButton")}</span></button>
        </div>
      </div>
      <div id="log-list" class="log-list" role="log" aria-label="${t("logsView.listAria")}"></div>
      <div id="log-more" class="log-more"></div>
    </div>`;
}

/** The list, its paging and the filters wired together; returns a function that stops it (timers, observer). */
function mountList(root, signal) {
  const list = root.querySelector("#log-list");
  const more = root.querySelector("#log-more");
  const count = root.querySelector("#log-count");
  let cursor = null;
  let shown = 0;
  let isLoading = false;
  // True from a failed load until the next one starts (the empty message must not cover the error card)
  let hasLoadFailed = false;
  let generation = 0;
  let isScanLimited = false;
  let timer = null;
  const observer = new IntersectionObserver((hits) => {
    if (hits.some((hit) => hit.isIntersecting) && cursor && !isLoading) void load(false);
  });

  const paint = () => {
    const empty = shown === 0 && !isLoading && !hasLoadFailed;
    count.textContent = shown ? `${t("logsView.shownCount", { count: shown })}${cursor ? t("logsView.scrollForMore") : ""}` : "";
    if (empty && !isScanLimited) list.innerHTML = `<div class="muted log-empty">${t("logsView.empty")}${filters.sources.size || filters.level || filters.text || filters.range !== "all" ? t("logsView.emptyHint") : ""}</div>`;
    more.innerHTML = "";
    if (shown >= MAX_ROWS && cursor) more.innerHTML = `<div class="muted">${t("logsView.maxReached", { max: MAX_ROWS })}</div>`;
    else if (cursor && isScanLimited) more.innerHTML = `<div class="muted">${t("logsView.scanLimited")} <button class="btn btn-sm" type="button" data-more>${t("logsView.keepSearching")}</button></div>`;
    else if (cursor) {
      more.innerHTML = `<button class="btn btn-sm" type="button" data-more>${t("logsView.loadMore")}</button>`;
      observer.observe(more);
    }
    more.querySelector("[data-more]")?.addEventListener("click", () => void load(false));
  };

  async function load(reset, attempt = 0) {
    const mine = reset ? ++generation : generation;
    if (isLoading && !reset) return;
    hasLoadFailed = false;
    observer.disconnect();
    isLoading = true;
    if (reset) {
      cursor = null;
      shown = 0;
      // An automatic retry keeps the error card until the new answer arrives (no flicker)
      if (attempt === 0) list.innerHTML = skelLines(5);
    }
    more.innerHTML = cursor ? `<span class="muted">${t("logsView.loading")}</span>` : "";
    try {
      const page = await apiFetch(`/api/logs/merged?${queryParams(cursor)}`, { signal });
      if (mine !== generation || signal.aborted) return;
      if (reset) list.innerHTML = "";
      list.insertAdjacentHTML("beforeend", page.entries.map((entry) => logEntryHtml(entry, { keyword: filters.text })).join(""));
      shown += page.entries.length;
      cursor = page.next;
      isScanLimited = page.isScanLimited;
    } catch (error) {
      if (error.name === "AbortError" || mine !== generation) return;
      hasLoadFailed = true;
      list.innerHTML = errorCard(error.message, { retryLabel: t("logsView.retry"), extraClass: "log-error" });
      list.querySelector("[data-retry]").addEventListener("click", () => void load(true));
      // The error card stays; the list reloads by itself a few times unless the person changed the filters or left the screen
      scheduleAutoRetry(attempt, { signal, isStillFailed: () => mine === generation && !!list.querySelector(".log-error"), retry: (next) => void load(true, next) });
      cursor = null;
    } finally {
      if (mine === generation) {
        isLoading = false;
        paint();
      }
    }
  }

  const reload = () => void load(true);
  let debounce = null;
  root.querySelector("#log-q").addEventListener("input", (event) => {
    filters.text = event.target.value;
    clearTimeout(debounce);
    debounce = setTimeout(reload, 300);
  });
  const bind = (id, key, after) => root.querySelector(id).addEventListener("change", (event) => {
    filters[key] = event.target.value;
    after?.();
    reload();
  });
  bind("#log-level", "level");
  bind("#log-order", "order");
  bind("#log-range", "range", () => root.querySelector(".log-custom-range").classList.toggle("hidden", filters.range !== "custom"));
  bind("#log-from", "from");
  bind("#log-to", "to");
  for (const box of root.querySelectorAll("[data-source]")) {
    box.addEventListener("change", () => {
      if (box.checked) filters.sources.add(box.dataset.source);
      else filters.sources.delete(box.dataset.source);
      reload();
    });
  }
  root.querySelector("#log-auto").addEventListener("change", (event) => {
    clearInterval(timer);
    if (event.target.checked) timer = setInterval(() => (list.isConnected ? reload() : clearInterval(timer)), 5000);
  });
  reload();
  return () => {
    clearInterval(timer);
    clearTimeout(debounce);
    observer.disconnect();
  };
}

export async function renderLogs(root, ctx) {
  ctx.frame(`${runHistorySlotHtml()}${filterBarHtml()}${listCardHtml()}${logFilesCardHtml()}`);
  markLogsSeen();
  const stop = mountList(root, ctx.signal);
  ctx.signal.addEventListener("abort", stop, { once: true });
  root.querySelector("#log-export").addEventListener("click", (event) => void exportLogs(event.currentTarget));
  void mountRunHistory(root.querySelector("#run-history"), ctx);
  await mountLogFilesCard(root.querySelector("#log-files"), ctx.signal);
}
