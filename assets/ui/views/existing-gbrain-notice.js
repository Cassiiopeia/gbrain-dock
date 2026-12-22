// One calm notice on the dashboard while the question about the user's own gbrain is still open (skipped or "decide later").

import { apiFetch, esc, navigateTo } from "../core.js";
import { t } from "../i18n.js";

/** Fills `slot` only while the question is open; draws nothing otherwise (also when the engine cannot answer). */
export async function mountExistingGbrainNotice(slot, signal) {
  if (!slot) return;
  const view = await apiFetch("/api/existing-gbrain", { signal }).catch(() => null);
  const isOpen = view?.isFound && (view.choice === null || view.choice === "later");
  if (!isOpen || signal?.aborted || !slot.isConnected) return;
  slot.innerHTML = `
    <section class="legacy-notice notice-inline" role="status">
      <div class="legacy-fold"><div class="legacy-inner">
        <strong class="legacy-title">${esc(t("existingGbrain.notice.title"))}</strong>
        <p class="legacy-body">${esc(t("existingGbrain.notice.body"))}</p>
        <div class="legacy-actions"><button class="btn btn-primary" type="button" data-eg-open>${esc(t("existingGbrain.notice.open"))}</button></div>
      </div></div>
    </section>`;
  slot.querySelector("[data-eg-open]").addEventListener("click", () => navigateTo("existing-gbrain"));
}
