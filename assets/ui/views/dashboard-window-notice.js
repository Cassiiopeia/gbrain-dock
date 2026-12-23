// Dashboard app-window notice: shown as a single line only when the WebView2 app window
// could not be opened and the page is shown in a browser (or Edge window) instead.
// Hidden inside the app window; unchanged state is not re-rendered so an expanded
// details block stays open.

import { apiFetch, esc, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

/** Marker injected into every page of the app window by the host. */
const APP_WINDOW_FLAG = "__dockAppWindow";

function noticeHtml(notice) {
  return `
    <div class="window-notice" role="status">
      <div class="window-notice-row">
        <span>${esc(notice.title)}</span>
        <button class="btn btn-sm" id="window-open" type="button">${t("dashboardWindowNotice.openAppWindow")}</button>
      </div>
      ${notice.hint ? `<div>${esc(notice.hint)}</div>` : ""}
      <details>
        <summary class="muted">${t("dashboardWindowNotice.details")}</summary>
        <div class="mono">${esc(notice.reason)}</div>
      </details>
    </div>`;
}

async function openAppWindow() {
  try {
    const result = await apiFetch("/api/window/open", { method: "POST", body: "{}" });
    // webview2 without "opened": the window exists but stayed behind other windows
    const failureKey = result.mode === "webview2" ? "dashboardWindowNotice.behind" : "dashboardWindowNotice.openFailed";
    showToast(result.opened ? t("dashboardWindowNotice.opened") : t(failureKey), result.opened ? undefined : "err");
  } catch (error) {
    // Event handlers have no caller to report to: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}

/** Fills `slot` from the status' windowNotice. */
export function renderWindowNotice(slot, notice) {
  if (!slot) return;
  const html = notice && !window[APP_WINDOW_FLAG] ? noticeHtml(notice) : "";
  if (slot.dataset.html === html) return;
  slot.dataset.html = html;
  slot.innerHTML = html;
  const button = slot.querySelector("#window-open");
  button?.addEventListener("click", () => withBusy(button, openAppWindow));
}
