// The last gbrain update or rollback that did not work: what happened, what is safe and what to press.
// The raw engine line stays behind "Details".
import { esc } from "../core.js";
import { t } from "../i18n.js";

/** Picks the sentence by what the engine guarantees for that state. */
function resultMessageKey({ action, state, steps = [] }) {
  const prefix = action === "rollback" ? "update.rollbackResult" : "update.result";
  if (state === "aborted") return `${prefix}.aborted`;
  if (state === "rolled_back") return "update.result.restored";
  // "failed": either the earlier state was put back, or restoring it failed and only the backup folder is certain.
  const isRestoreBroken = steps.some((step) => step.startsWith("restore failed"));
  if (isRestoreBroken) return `${prefix}.notRestored`;
  return action === "rollback" ? "update.rollbackResult.kept" : "update.result.restored";
}

export function gbrainResultHtml(lastResult) {
  if (!lastResult?.error) return "";
  return `<div class="pill pill-err" style="margin-top:6px;">${t(resultMessageKey(lastResult))}</div>
    <details style="margin-top:4px;"><summary class="muted">${t("update.resultDetails")}</summary><div class="mono muted">${esc(lastResult.error)}</div></details>`;
}
