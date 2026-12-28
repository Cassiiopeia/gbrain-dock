// Said on the dashboard while a save that gbrain took is not written yet: until then the page cannot be found or read.

import { apiFetch, esc, fmtTime } from "../core.js";
import { t } from "../i18n.js";

const LOOK_AGAIN_MS = 15_000;

function noticeHtml(waiting) {
  if (!waiting.count) return "";
  const reason = waiting.lockFolder ? t("waiting-saves.lockFolder", { folder: waiting.lockFolder }) : t("waiting-saves.unknown");
  return `
    <section class="legacy-notice" role="status">
      <div class="legacy-fold"><div class="legacy-inner">
        <strong class="legacy-title">${esc(t("waiting-saves.title", { count: waiting.count }))}</strong>
        <p class="legacy-body">${esc(t("waiting-saves.since", { time: fmtTime(waiting.since) }))} ${esc(reason)}</p>
        <p class="legacy-body">${esc(t("waiting-saves.goesAway", { seconds: waiting.shownAfterSeconds }))}</p>
      </div></div>
    </section>`;
}

/** Looks again on a timer, so the notice comes and goes without a reload. */
export async function mountWaitingSavesNotice(slot, signal) {
  if (!slot) return;
  let shown = "";
  let isLooking = false;
  const look = async () => {
    if (isLooking) return;
    isLooking = true;
    try {
      const html = noticeHtml(await apiFetch("/api/database/waiting-saves", { signal }));
      // Only a change is drawn: the same words again would be read out again
      if (html !== shown && slot.isConnected) slot.innerHTML = shown = html;
    } catch {
      // An engine that does not answer has its own alert; what was seen last stays until the next look
    } finally {
      isLooking = false;
    }
  };
  await look();
  const timer = setInterval(() => (slot.isConnected && !signal?.aborted ? void look() : clearInterval(timer)), LOOK_AGAIN_MS);
}
