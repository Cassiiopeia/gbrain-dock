// One group of failures. Collapsed it shows "N failed" and a [Retry] button; expanded it lists each item
// with a plain-language reason and a collapsed "Details" block (raw message).
// Shared by past-conversation import and the session summary. The open state survives re-renders.

import { LOCALE, t } from "../i18n.js";
import { esc } from "../core.js";
import { icon } from "../icons.js";

const opened = new Set();
const bound = new WeakSet();

/** A file path shows only its last two segments; the full path appears on hover. */
const shortPath = (path) => path.split(/[\\/]/).filter(Boolean).slice(-2).join("/") || path;

function itemHtml(key, item, isPath) {
  const detailKey = `${key}|${item.title}`;
  return `
    <li class="fail-item">
      <div class="fail-title ${isPath ? "mono" : ""}" title="${esc(item.title)}">${esc(isPath ? shortPath(item.title) : item.title)}</div>
      <div class="fail-text">${esc(item.text ?? t("failureGroup.unknownCause"))}</div>
      ${item.hint ? `<div class="fail-hint muted">${esc(item.hint)}</div>` : ""}
      <details class="set-more" data-fail-detail="${esc(detailKey)}" ${opened.has(detailKey) ? "open" : ""}><summary class="muted">${t("failureGroup.details")}</summary><pre class="fail-raw mono">${esc(item.reason)}</pre></details>
    </li>`;
}

/**
 * `key` names the group (used to remember its open state), `items` are { title, reason (raw), text, hint },
 * `retry` holds the retry button's attribute string and its disabled flag.
 * `isPath` is true when title is a file path.
 */
export function failureGroupHtml({ key, count, items, retry, isPath = false }) {
  const isOpen = opened.has(key);
  const id = `fail-${key}`;
  return `
    <div class="fail-group" data-fail-group="${esc(key)}">
      <div class="fail-head">
        <button class="fail-toggle" type="button" data-fail-toggle="${esc(key)}" aria-expanded="${isOpen}" aria-controls="${id}">${icon("chevronRight", { size: 14 })}<span>${t("failureGroup.failedCount", { count: count.toLocaleString(LOCALE) })}</span></button>
        <button class="btn btn-sm" type="button" ${retry.attr} ${retry.disabled ? "disabled" : ""}>${icon("refresh", { size: 14 })}<span>${t("failureGroup.retry")}</span></button>
      </div>
      <ul class="fail-list" id="${id}" ${isOpen ? "" : "hidden"}>${items.map((item) => itemHtml(key, item, isPath)).join("")}</ul>
    </div>`;
}

/** Wires expand/collapse for the groups inside `host`, once. */
export function bindFailureGroups(host) {
  if (bound.has(host)) return;
  bound.add(host);
  host.addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-fail-toggle]");
    if (!toggle) return;
    const key = toggle.dataset.failToggle;
    const isOpen = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(isOpen));
    host.querySelector(`#fail-${CSS.escape(key)}`)?.toggleAttribute("hidden", !isOpen);
    if (isOpen) opened.add(key);
    else opened.delete(key);
  });
  // The toggle event does not bubble, so listen in the capture phase.
  host.addEventListener("toggle", (event) => {
    const detail = event.target.dataset?.failDetail;
    if (!detail) return;
    if (event.target.open) opened.add(detail);
    else opened.delete(detail);
  }, true);
}
