// The last gbrain update or rollback that did not work: what happened, what is safe and what to press.
// The raw engine line stays behind "Details".
import { esc, reportProblem } from "../core.js";
import { t } from "../i18n.js";

/** The engine could not be put back: automatic updates are paused and rolling back comes first. */
export const isRestoreBroken = (result) => result?.state === "failed" && (result.steps ?? []).some((step) => step.startsWith("restore failed"));

/** Picks the sentence by what the engine guarantees for that state. */
function resultMessageKey({ action, state, steps = [] }, canRollback) {
  const prefix = action === "rollback" ? "update.rollbackResult" : "update.result";
  if (state === "aborted") return `${prefix}.aborted`;
  if (state === "rolled_back") return "update.result.restored";
  // "failed": either the earlier state was put back, or restoring it failed and only the backup folder is certain.
  if (isRestoreBroken({ state, steps })) return canRollback ? `${prefix}.notRestored` : `${prefix}.notRestoredNoRollback`;
  return action === "rollback" ? "update.rollbackResult.kept" : "update.result.restored";
}

export function gbrainResultHtml(lastResult, canRollback, isRestoreNeeded = isRestoreBroken(lastResult)) {
  if (!lastResult?.error) return "";
  const broken = isRestoreNeeded
    ? `<div class="muted" style="margin-top:4px;">${t("update.autoPaused")}</div><button id="gb-report" class="btn btn-sm" type="button" style="margin-top:6px;">${t("update.sendFeedback")}</button>`
    : "";
  // Needed without a failed restore (the brain went missing later): say what to do, not what happened then
  const key = isRestoreNeeded && !isRestoreBroken(lastResult) ? (canRollback ? "update.result.notRestored" : "update.result.notRestoredNoRollback") : resultMessageKey(lastResult, canRollback);
  return `<div class="result-note" style="margin-top:6px;">${t(key)}</div>${broken}
    <details style="margin-top:4px;"><summary class="muted">${t("update.resultDetails")}</summary><div class="mono muted">${esc(lastResult.error)}</div></details>`;
}

/** Opens a feedback draft with the error filled in; the person reads and sends it, secrets are masked when the draft is built. */
export function bindGbrainResult(lastResult) {
  document.getElementById("gb-report")?.addEventListener("click", () => reportProblem({ title: t("update.reportTitle"), body: lastResult.error }));
}
