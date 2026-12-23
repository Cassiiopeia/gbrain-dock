// One-line "Next run: ..." shown on the document index and session cleanup screens; the schedule link goes to the automatic run schedule in settings.

import { apiFetch, esc, fmtTime, navigateTo } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";

/** The line's place: it keeps its height while the answer is on its way, so the screen does not jump. */
export function nextRunSlotHtml() {
  return `<div id="next-run" class="next-run" aria-live="polite"><span class="muted">${t("nextRun.label")}</span><span class="skel skel-line next-run-skel"></span></div>`;
}

function lineHtml(capture, { isForDocuments }) {
  const every = capture.summarizeEveryMinutes;
  // Without a timed run the background summaries are still coming
  const text = capture.nextRunAt ? fmtTime(capture.nextRunAt) : every ? t("nextRun.everyOnly", { n: every }) : t("nextRun.none");
  const also = capture.nextRunAt && every ? `<span class="muted">${esc(t("nextRun.alsoEvery", { n: every }))}</span>` : "";
  // The summaries above are not documents: without a timed run they are indexed only when asked (or when just added)
  const docs = isForDocuments && !capture.nextRunAt ? `<span class="muted">${esc(t("nextRun.documentsNotScheduled"))}</span>` : "";
  return `<span class="muted">${t("nextRun.label")}</span><strong class="mono">${esc(text)}</strong>${also}${docs}<button class="btn btn-ghost btn-xs" type="button" data-schedule-link><span>${t("nextRun.changeSchedule")}</span>${icon("chevronRight", { size: 13 })}</button>`;
}

/** Fills the line from the capture state (next run comes from the engine's schedule) and wires the link to the settings section. */
export async function mountNextRun(slot, signal, { isForDocuments = false } = {}) {
  if (!slot) return;
  let capture;
  try {
    capture = await apiFetch("/api/capture?worklogs=0", { signal });
  } catch (error) {
    if (error.name === "AbortError") return;
    // The line only hints; without it the screen still works.
    slot.innerHTML = `<span class="muted">${t("nextRun.unavailable")}</span>`;
    return;
  }
  if (!slot.isConnected) return;
  slot.innerHTML = lineHtml(capture, { isForDocuments });
  slot.querySelector("[data-schedule-link]").addEventListener("click", () => void navigateTo("settings", { focusId: "set-sec-schedule" }));
}
