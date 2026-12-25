// Browsing one team brain without a search: its newest pages, a filter for sessions, and "Show more" for the next page.

import { apiFetch, esc } from "../core.js";
import { skelCard, emptyCard, errorCard } from "../loader.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { dayText, kindChipHtml } from "./memory-detail.js";

/** The open browse: id is null when none is open. items are the pages shown so far, nextOffset is null on the last page. */
export const browse = { id: null, name: "", filter: "all", items: [], nextOffset: null, isLoading: false, error: null };
let request = 0;

const FILTERS = [
  ["all", "brains.browseAll"],
  ["session", "brains.browseSessions"],
];

export function closeBrowse() {
  request++;
  Object.assign(browse, { id: null, items: [], nextOffset: null, isLoading: false, error: null });
}

export function browseHtml() {
  const filters = FILTERS.map(([value, label]) => `<button type="button" class="chip-filter ${browse.filter === value ? "is-active" : ""}" data-browse-filter="${value}" aria-pressed="${browse.filter === value}">${t(label)}</button>`).join("");
  const head = `<div class="row brain-browse-head"><span class="brain-name">${esc(browse.name)}</span><div class="chip-row" role="group">${filters}</div><button type="button" class="btn btn-sm btn-ghost" data-browse-close>${t("brains.close")}</button></div>`;
  if (browse.error) return `${head}${errorCard(browse.error, { title: browse.name })}`;
  if (!browse.items.length) return `${head}${browse.isLoading ? skelCard(3) : emptyCard(t("brains.browseEmpty"), "empty-store")}`;
  const rows = browse.items
    .map(
      (item, index) => `
      <button type="button" class="mem-row" data-browse-hit="${index}">
        <span class="mem-head"><span class="mem-title">${esc(item.title)}</span>${kindChipHtml(item.kind)}<span class="mem-date muted">${esc(dayText(item.date))}</span></span>
        <span class="mem-snippet">${esc(item.snippet || item.hint)}</span>
      </button>`,
    )
    .join("");
  const more = browse.nextOffset === null ? "" : `<div class="row"><button type="button" class="btn btn-sm" data-browse-more ${browse.isLoading ? "disabled" : ""}>${t("brains.more")}${icon("chevronDown")}</button></div>`;
  return `${head}<div class="card set-card mem-list">${rows}</div>${more}`;
}

/** First page of a brain (or of another filter), or the next page appended to what is shown. */
export async function loadBrowse(paint, { isMore = false } = {}) {
  const mine = ++request;
  browse.isLoading = true;
  browse.error = null;
  if (!isMore) Object.assign(browse, { items: [], nextOffset: null });
  paint();
  try {
    const params = new URLSearchParams({ id: browse.id, filter: browse.filter, offset: String(isMore ? browse.nextOffset : 0) });
    const page = await apiFetch(`/api/brains/browse?${params}`);
    if (mine !== request) return;
    browse.items = isMore ? [...browse.items, ...page.items] : page.items;
    browse.nextOffset = page.nextOffset;
  } catch (error) {
    if (mine !== request) return;
    browse.error = error.message;
  }
  browse.isLoading = false;
  paint();
}

export function openBrowse(brain, paint) {
  Object.assign(browse, { id: brain.id, name: brain.name, filter: "all" });
  return loadBrowse(paint);
}

/** Clicks inside the results area that belong to browsing; true when the click was one of them. */
export function handleBrowseClick(event, { paint, openHit }) {
  if (event.target.closest("[data-browse-close]")) return closeBrowse(), paint(), true;
  const filter = event.target.closest("[data-browse-filter]");
  if (filter) return browse.filter !== filter.dataset.browseFilter && ((browse.filter = filter.dataset.browseFilter), void loadBrowse(paint)), true;
  if (event.target.closest("[data-browse-more]")) return void loadBrowse(paint, { isMore: true }), true;
  const row = event.target.closest("[data-browse-hit]");
  if (row) return openHit(browse.items[Number(row.dataset.browseHit)]), true;
  return false;
}
