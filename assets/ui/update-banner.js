// Banner for a running self update. The app downloads the release, stops itself, swaps its exe and starts the new
// version, so this page loses its engine for a while. While it is away the banner says so and keeps asking; when the
// new version answers (with a new session token, so the page is reloaded) it reports how the update ended.

import { apiFetch, esc, productName, renderCurrentView, showToast, updateNavBadge } from "./core.js";
import { t } from "./i18n.js";

const PENDING_KEY = "gbrain-dock-update-pending";
const POLL_MS = 1500;
const GIVE_UP_MS = 10 * 60 * 1000;

let timer = null;

function banner() {
  let element = document.getElementById("update-banner");
  if (!element) {
    element = document.createElement("div");
    element.id = "update-banner";
    element.className = "update-banner hidden";
    element.setAttribute("role", "status");
    document.body.prepend(element);
  }
  return element;
}

function show(text, kind = "info") {
  const element = banner();
  element.className = `update-banner ${kind}`;
  element.innerHTML = `<span class="update-spinner" aria-hidden="true"></span><span>${esc(text)}</span>`;
}

function hide() {
  banner().className = "update-banner hidden";
}

function readPending() {
  try {
    return JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null");
  } catch {
    // A damaged value is the same as no update in flight.
    return null;
  }
}

/** What happened to the update this page was waiting for, or null while it is still running. */
function outcomeFor(state, pending) {
  if (state.updating) return null;
  if (state.lastUpdate && state.lastUpdate.finishedAt >= pending.startedAt) return state.lastUpdate;
  if (state.status === "error") return { outcome: "failed", error: state.error, targetVersion: "" };
  return state.currentVersion !== pending.from ? { outcome: "updated", targetVersion: state.currentVersion } : null;
}

function report(result) {
  sessionStorage.removeItem(PENDING_KEY);
  hide();
  if (result.outcome === "updated") showToast(t("ub.updated", { version: result.targetVersion }));
  else if (result.outcome === "rolled_back") showToast(t("ub.rolledBack", { error: result.error ?? "" }), "err");
  else showToast(t("ub.failed", { error: result.error ?? "" }), "err");
  // A page drawn while the update still ran keeps saying "updating" until it is drawn again
  void renderCurrentView();
}

function poll(pending) {
  clearTimeout(timer);
  let sawDown = false;
  const tick = async () => {
    if (Date.now() - pending.at > GIVE_UP_MS) {
      sessionStorage.removeItem(PENDING_KEY);
      show(t("ub.lost", { product: productName() }), "err");
      return;
    }
    try {
      const state = await apiFetch("/api/update");
      if (sawDown) {
        // The engine came back: its page and token are new, so load them. The banner code reports the outcome after that.
        location.reload();
        return;
      }
      const result = outcomeFor(state, pending);
      if (result) {
        report(result);
        return;
      }
      show(state.updating?.message || t("ub.updating"));
    } catch (error) {
      // A new version answers with another session token (unauthorized); no answer at all means the old one is gone.
      // The page stays as it is, with what was typed: apiFetch says how to open it again.
      if (error.code === "unauthorized") {
        hide();
        return;
      }
      sawDown = true;
      show(t("ub.restarting"));
    }
    timer = setTimeout(tick, POLL_MS);
  };
  void tick();
}

/** Called after the update was started from this page. */
export function watchUpdate(fromVersion) {
  const pending = { from: fromVersion, startedAt: new Date(Date.now() - 5000).toISOString(), at: Date.now() };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  show(t("ub.starting"));
  poll(pending);
}

/** On every page load: pick up an update that is running or that this page was waiting for. */
export async function initUpdateBanner() {
  const pending = readPending();
  let state = null;
  try {
    state = await apiFetch("/api/update");
    updateNavBadge(Boolean(state?.hasUpdate));
  } catch {
    // Without an answer there is nothing to show now; a pending update keeps being watched below.
  }
  if (state?.updating) {
    show(state.updating.message || t("ub.updating"));
    poll(pending ?? { from: state.currentVersion, startedAt: state.updating.startedAt ?? new Date().toISOString(), at: Date.now() });
    return;
  }
  if (!pending) return;
  const result = state ? outcomeFor(state, pending) : null;
  if (result) report(result);
  else poll(pending);
}
