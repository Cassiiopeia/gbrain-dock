// Loading for the views: a view draws its frame at once (static parts plus skeleton placeholders) and every card fills
// in when its own data arrives. The last data of a card is kept in memory (stale-while-revalidate: coming back to a view
// shows it immediately and refreshes in the background), a card that fails shows an inline error with a retry button,
// and a render the user already left (a newer view render started) discards its answers and cancels its requests.

import { apiFetch, esc, renderCurrentView, reportProblem, showToast } from "./core.js";
import { t } from "./i18n.js";

/** key -> { data, json } of the last answer of a card. */
const lastData = new Map();

const LINE_WIDTHS = [92, 78, 60, 85, 70];

/** Waits before a failed card reloads by itself (growing; the Try again button stays for the person). */
const AUTO_RETRY_WAITS_MS = [3000, 6000, 12000];

/** Runs retry(nextAttempt) after the next wait of a failed card; nothing once the screen was left, the card changed or the tries are used up. */
export function scheduleAutoRetry(attempt, { signal, isStillFailed, retry }) {
  const wait = AUTO_RETRY_WAITS_MS[attempt];
  if (wait === undefined || signal?.aborted) return;
  const timer = setTimeout(() => {
    if (!signal?.aborted && isStillFailed()) retry(attempt + 1);
  }, wait);
  signal?.addEventListener("abort", () => clearTimeout(timer), { once: true });
}

/**
 * Shows "Could not load" with Try again inside a card body and reloads by itself a few times.
 * `load(attempt)` reloads the body; `placeholderHtml` is drawn again when the person presses Try again.
 */
export function showFailedBody(body, error, { title = t("common.loadFailed"), signal, attempt = 0, placeholderHtml, load }) {
  body.innerHTML = errorCard(error.message, { title, retryLabel: t("common.retry") });
  body.querySelector("[data-retry]")?.addEventListener("click", () => {
    body.innerHTML = placeholderHtml;
    void load(0);
  });
  scheduleAutoRetry(attempt, { signal, isStillFailed: () => body.isConnected && !!body.querySelector(".card-error"), retry: (next) => void load(next) });
}

/** The newest load of each card element; an older chain of automatic retries stops when a newer load started. */
const newestLoadOfElement = new WeakMap();

/** Shimmer bars only: title bar, text bars (widths in %), one row bar. */
export function skelBars(widths, { hasTitle = false, hasRow = false } = {}) {
  const bars = widths.map((width) => `<span class="skel skel-line" style="width:${width}%"></span>`).join("");
  return `${hasTitle ? `<span class="skel skel-title"></span>` : ""}${bars}${hasRow ? `<span class="skel skel-row"></span>` : ""}`;
}

/** Shimmer bars with the screen-reader label. */
export function skelBody(widths, { label = t("common.loading"), ...shape } = {}) {
  return `<span class="sr-only">${label}</span>${skelBars(widths, shape)}`;
}

/** Failed card: optional title, message, optional retry button (the caller binds `retryAttr`). */
export function errorCard(message, { title = "", retryLabel = "", retryAttr = "data-retry", extraClass = "", canReport = false } = {}) {
  const head = title ? `<div class="card-title">${esc(title)}</div>` : "";
  const retry = retryLabel ? `<button class="btn btn-sm" type="button" ${retryAttr}>${esc(retryLabel)}</button>` : "";
  const report = canReport ? ` <button class="btn btn-sm" type="button" data-report>${t("common.report")}</button>` : "";
  const button = `${retry}${report}`;
  return `<div class="card card-error${extraClass ? ` ${extraClass}` : ""}">${head}<p>${esc(message)}</p>${button}</div>`;
}

/** Card with one muted line: nothing to list, nothing matched. */
/** A drawing in both themes; styles.css shows the one that matches. */
export const artPictureHtml = (name) => `<span class="art-picture" aria-hidden="true"><img class="art-light" src="/art/${name}.svg" alt=""><img class="art-dark" src="/art/${name}-dark.svg" alt=""></span>`;

/** `art` (a name under assets/ui/art) only where the screen has nothing else to show. */
export function emptyCard(text, art) {
  return `<div class="card muted${art ? " art-empty" : ""}">${art ? artPictureHtml(art) : ""}<span>${esc(text)}</span></div>`;
}

/** Placeholder card: a title bar and `lines` text bars with the shimmer. */
export function skelCard(lines = 3) {
  const bars = Array.from({ length: lines }, (_, index) => `<span class="skel skel-line" style="width:${LINE_WIDTHS[index % LINE_WIDTHS.length]}%"></span>`).join("");
  return `<div class="card" aria-busy="true"><span class="sr-only">${t("common.loading")}</span><span class="skel skel-title"></span>${bars}</div>`;
}

/** Bars only, for a list that sits inside a card of the view. */
export function skelLines(lines = 4) {
  return `<div aria-busy="true"><span class="sr-only">${t("common.loading")}</span>${Array.from({ length: lines }, (_, index) => `<span class="skel skel-line" style="width:${LINE_WIDTHS[index % LINE_WIDTHS.length]}%"></span>`).join("")}</div>`;
}

/** Placeholder for a table: header bar and rows. */
export function skelTable(rows = 4) {
  const bars = Array.from({ length: rows }, () => `<span class="skel skel-row"></span>`).join("");
  return `<div class="card" aria-busy="true"><span class="sr-only">${t("common.loading")}</span><span class="skel skel-title"></span>${bars}</div>`;
}

/** A container the view fills later; `display: contents` keeps it out of the surrounding grid. */
export function slot(id, placeholderHtml) {
  return `<div class="slot" id="${esc(id)}">${placeholderHtml}</div>`;
}

function errorCardHtml(label, error) {
  const note = error.code === "not_available" ? t("common.unavailable") : t("common.loadFailed");
  return errorCard(error.message, { title: `${label} — ${note}`, retryLabel: t("common.retry"), canReport: true });
}

/**
 * Context handed to a view's render function.
 * `refresh`: the view is already on screen (an action changed something): keep the DOM and replace each card in place.
 */
export function createViewContext({ root, view, refresh, signal, isCurrent }) {
  const ctx = {
    root,
    view,
    signal,
    refresh,
    /** Keeps data a card obtained apart from card() (a poll) as that card's last data. */
    remember(key, data) {
      lastData.set(key, { data, json: JSON.stringify(data) });
    },
    /** false once the user moved on (another render started or this one was aborted). */
    get alive() {
      return isCurrent() && !signal.aborted;
    },
    fetch: (path, options = {}) => apiFetch(path, { ...options, signal }),

    /** Puts buttons into the page header next to the refresh button (until another view opens); returns their container. */
    setActions(html) {
      const holder = document.getElementById("view-actions");
      holder.innerHTML = html;
      return holder;
    },

    /** Draws the view frame; a refresh of the same view leaves the existing frame (and what the user typed) alone. */
    frame(html) {
      if (refresh && root.dataset.view === view) return false;
      root.dataset.view = view;
      root.innerHTML = html;
      return true;
    },

    /**
     * Loads one card: `load(signal)` -> data, `render(data, element)` fills it. With a `key`, the last data is drawn first
     * and replaced only when the fresh answer differs. `alsoFills`: other containers the same render fills; a failure
   * empties them so only the error card stays. Resolves with the fresh data, or undefined when it was discarded or failed.
     */
    async card(element, spec, again) {
      if (!element) return undefined;
      const { key, label = "", load, render, alsoFills = [] } = spec;
      const attempt = again?.attempt ?? 0;
      const placeholder = again?.placeholder ?? element.innerHTML;
      const loadId = again?.loadId ?? (newestLoadOfElement.get(element) ?? 0) + 1;
      newestLoadOfElement.set(element, loadId);
      const known = !refresh && key ? lastData.get(key) : undefined;
      let shown;
      if (known) {
        render(known.data, element);
        shown = known.json;
      }
      try {
        const data = await load(signal);
        if (!ctx.alive || !element.isConnected) return undefined;
        const json = JSON.stringify(data);
        if (key) lastData.set(key, { data, json });
        if (json !== shown) {
          // Fade in only when the content replaces a placeholder, not on a repaint
          const isReplacingPlaceholder = !!element.querySelector(".skel");
          render(data, element);
          if (isReplacingPlaceholder) {
            element.classList.add("is-filled");
            setTimeout(() => element.classList.remove("is-filled"), 300);
          }
        }
        return data;
      } catch (error) {
        if (!ctx.alive || error.name === "AbortError") return undefined;
        if (shown !== undefined || refresh) {
          showToast(t("loader.stale", { label: label || t("common.screen"), error: error.message }), "err");
          return undefined;
        }
        for (const other of alsoFills) other.innerHTML = "";
        element.innerHTML = errorCardHtml(label, error);
        element.querySelector("[data-report]")?.addEventListener("click", () => reportProblem({ title: `${label || t("common.screen")} — ${t("common.loadFailed")}`, body: error.message }));
        element.querySelector("[data-retry]")?.addEventListener("click", () => {
          if (!ctx.alive) return void renderCurrentView();
          element.innerHTML = placeholder;
          void ctx.card(element, spec);
        });
        // The error card stays until a later try succeeds; the placeholder is not drawn again (no flicker)
        scheduleAutoRetry(attempt, {
          signal,
          isStillFailed: () => element.isConnected && newestLoadOfElement.get(element) === loadId && !!element.querySelector(".card-error"),
          retry: (nextAttempt) => void ctx.card(element, spec, { attempt: nextAttempt, placeholder, loadId }),
        });
        return undefined;
      }
    },
  };
  return ctx;
}
