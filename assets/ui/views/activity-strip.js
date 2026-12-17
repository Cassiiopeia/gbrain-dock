// "Work in progress" at the top of every screen except the dashboard (which already lists it). Trial feature activityStrip.
import { apiFetch, esc, navigateTo } from "../core.js";
import { t } from "../i18n.js";

const FAST_MILLISECONDS = 3_000;
const IDLE_MILLISECONDS = 15_000;
let stopLoop = () => {};

function rowHtml(item) {
  const isKnown = item.total > 0 && item.done !== null;
  const width = isKnown ? Math.min(100, Math.round((item.done / item.total) * 100)) : 0;
  const fill = isKnown ? `<div class="progress-fill" style="width:${width}%;"></div>` : `<div class="progress-fill progress-indeterminate"></div>`;
  return `<span class="strip-label">${esc(item.label)}</span><div class="progress-track strip-track" role="progressbar" aria-label="${esc(item.label)}">${fill}</div>`;
}

/** One line: the first running job, how many more, and a way to the full list. */
function stripHtml(items, isPreview) {
  const running = items.filter((item) => item.state === "running" || item.state === "queued");
  // A kept strip takes no room while idle; the preview still has to show where it sits.
  if (!running.length) return isPreview ? `<span class="muted">${t("features.stripIdle")}</span>` : "";
  const more = running.length > 1 ? `<span class="pill pill-muted">${t("features.stripMore", { count: running.length - 1 })}</span>` : "";
  return `${rowHtml(running[0])}${more}<button type="button" class="btn btn-sm btn-ghost" data-strip-open>${t("features.stripOpen")}</button>`;
}

/** Shows or hides the strip; calling it again restarts the one refresh loop. */
export function mountActivityStrip(slot, isShown, isPreview = false) {
  stopLoop();
  slot.classList.toggle("hidden", !isShown);
  if (!isShown) {
    slot.innerHTML = "";
    return;
  }
  let timer = null;
  let isStopped = false;
  const tick = async () => {
    let isBusy = false;
    if (!document.hidden) {
      try {
        const { items } = await apiFetch("/api/activity");
        if (isStopped) return;
        slot.innerHTML = stripHtml(items, isPreview);
        isBusy = items.some((item) => item.state === "running");
      } catch {
        // Keep what is drawn and read again next time.
      }
    }
    if (!isStopped) timer = setTimeout(tick, isBusy ? FAST_MILLISECONDS : IDLE_MILLISECONDS);
  };
  slot.onclick = (event) => {
    if (event.target.closest("[data-strip-open]")) void navigateTo("dashboard");
  };
  stopLoop = () => {
    isStopped = true;
    clearTimeout(timer);
  };
  void tick();
}
