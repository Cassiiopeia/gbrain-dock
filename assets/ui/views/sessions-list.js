// Sessions screen: filter bar and list. The server filters; inputs survive re-renders.

import { LOCALE, t } from "../i18n.js";
import { apiFetch, esc, fmtTime } from "../core.js";
import { sessionBadgesHtml } from "./concepts.js";
import { openWorklogModal } from "./worklog-modal.js";
import { errorCard } from "../loader.js";

const PAGE = 30;
const SEARCH_DELAY_MS = 300;
const STATE_OPTIONS = [["all", t("sessionsList.stateAll")], ["pending", t("sessionsList.statePending")], ["summarized", t("sessionsList.stateSummarized")]];

/** Filters and visible count: kept when leaving and returning to the screen. */
const filter = { tool: "", state: "all", from: "", to: "", q: "", limit: PAGE };

export const sessionQuery = () => new URLSearchParams(Object.entries(filter).filter(([, value]) => value !== "" && value !== "all").map(([key, value]) => [key, String(value)]));

function rowHtml(item) {
  const open = item.worklog ? `<button class="btn btn-sm" type="button" data-open-worklog data-date="${esc(item.worklog.date)}" data-id="${esc(item.worklog.id)}">${t("sessionsList.viewSummary")}</button>` : "";
  return `
    <tr>
      <td class="mono session-time">${esc(fmtTime(item.capturedAt))}</td>
      <td class="nowrap">${esc(item.tool)}</td>
      <td><div class="session-title"><strong>${esc(item.title)}</strong>${item.cwd ? `<div class="muted mono" title="${esc(item.cwd)}">${esc(item.cwd)}</div>` : ""}</div></td>
      <td class="nowrap">${t("sessionsList.cyclesCount", { count: item.cycles.toLocaleString(LOCALE) })}</td>
      <td class="session-state">${sessionBadgesHtml(item.isSummarized, item.giveUp)}${item.model ? `<div class="muted mono session-model" title="${t("sessionsList.colModel")}">${esc(item.model)}</div>` : ""}</td>
      <td class="nowrap">${open}</td>
    </tr>`;
}

function rowsHtml(overview) {
  const shown = overview.items.length;
  const empty = overview.totals.sessions === 0 ? t("sessionsList.emptyNone") : t("sessionsList.emptyNoMatch");
  return `
    <div class="muted" style="margin-bottom:8px;">${t("sessionsList.showing", { matched: overview.matched.toLocaleString(LOCALE), shown: shown.toLocaleString(LOCALE) })}</div>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>${t("sessionsList.colSavedAt")}</th><th>${t("sessionsList.colTool")}</th><th>${t("sessionsList.colTitleCwd")}</th><th>${t("sessionsList.colSaves")}</th><th>${t("sessionsList.colState")}</th><th></th></tr></thead>
        <tbody>${shown ? overview.items.map(rowHtml).join("") : `<tr><td colspan="6" class="muted">${empty}</td></tr>`}</tbody>
      </table>
    </div>
    ${overview.matched > shown ? `<div class="row" style="margin-top:10px;"><button class="btn btn-sm" type="button" id="sessions-more">${t("sessionsList.loadMore", { count: (overview.matched - shown).toLocaleString(LOCALE) })}</button></div>` : ""}`;
}

export function sessionListHtml(overview) {
  const tools = overview.tools.map((tool) => `<option value="${esc(tool.tool)}" ${filter.tool === tool.tool ? "selected" : ""}>${esc(tool.tool)} (${tool.sessions})</option>`).join("");
  const states = STATE_OPTIONS.map(([value, label]) => `<option value="${value}" ${filter.state === value ? "selected" : ""}>${label}</option>`).join("");
  return `
    <div class="filter-bar" role="search">
      <div class="field"><label for="ses-tool">${t("sessionsList.filterTool")}</label><select id="ses-tool" class="select"><option value="">${t("sessionsList.stateAll")}</option>${tools}</select></div>
      <div class="field"><label for="ses-state">${t("sessionsList.filterState")}</label><select id="ses-state" class="select">${states}</select></div>
      <div class="field"><label for="ses-from">${t("sessionsList.filterFrom")}</label><input id="ses-from" class="input" type="date" value="${esc(filter.from)}"></div>
      <div class="field"><label for="ses-to">${t("sessionsList.filterTo")}</label><input id="ses-to" class="input" type="date" value="${esc(filter.to)}"></div>
      <div class="field grow"><label for="ses-q">${t("sessionsList.filterSearch")}</label><input id="ses-q" class="input" type="search" value="${esc(filter.q)}" placeholder="${t("sessionsList.searchPlaceholder")}"></div>
      <button class="btn btn-sm" type="button" id="ses-reset">${t("sessionsList.reset")}</button>
    </div>
    <div id="sessions-rows">${rowsHtml(overview)}</div>`;
}

function bindRows(root, ctx) {
  for (const button of root.querySelectorAll("[data-open-worklog]")) button.addEventListener("click", () => void openWorklogModal(button.dataset.date, button.dataset.id));
  root.querySelector("#sessions-more")?.addEventListener("click", () => {
    filter.limit += PAGE;
    void reload(root, ctx);
  });
}

async function reload(root, ctx) {
  const rows = root.querySelector("#sessions-rows");
  rows.setAttribute("aria-busy", "true");
  try {
    const overview = await apiFetch(`/api/sessions?${sessionQuery()}`, { signal: ctx?.signal });
    if (!rows.isConnected) return;
    rows.innerHTML = rowsHtml(overview);
    bindRows(root, ctx);
  } catch (error) {
    if (error.name === "AbortError") return;
    rows.innerHTML = errorCard(error.message);
  } finally {
    rows.removeAttribute("aria-busy");
  }
}

export function bindSessionList(root, _overview, ctx) {
  const apply = () => {
    filter.limit = PAGE;
    void reload(root, ctx);
  };
  const bind = (id, key, { wait = false } = {}) => {
    let timer = null;
    root.querySelector(id).addEventListener(wait ? "input" : "change", (event) => {
      filter[key] = event.target.value;
      clearTimeout(timer);
      if (wait) timer = setTimeout(apply, SEARCH_DELAY_MS);
      else apply();
    });
  };
  bind("#ses-tool", "tool");
  bind("#ses-state", "state");
  bind("#ses-from", "from");
  bind("#ses-to", "to");
  bind("#ses-q", "q", { wait: true });
  root.querySelector("#ses-reset").addEventListener("click", () => {
    Object.assign(filter, { tool: "", state: "all", from: "", to: "", q: "", limit: PAGE });
    for (const [id, value] of [["#ses-tool", ""], ["#ses-state", "all"], ["#ses-from", ""], ["#ses-to", ""], ["#ses-q", ""]]) root.querySelector(id).value = value;
    void reload(root, ctx);
  });
  bindRows(root, ctx);
}
