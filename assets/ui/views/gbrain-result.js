// The last gbrain update or rollback that did not work: what happened, what is safe and what to press.
// The raw engine line stays behind "Details".
import { esc, reportProblem } from "../core.js";
import { t } from "../i18n.js";
import { askBeforeUpdatingWithoutDatabaseBackup } from "./gbrain-apply.js";

/** The engine could not be put back: automatic updates are paused and rolling back comes first. */
export const isRestoreBroken = (result) => result?.state === "failed" && (result.steps ?? []).some((step) => step.startsWith("restore failed"));

/** The step names that have a sentence (failedPhase of a rolled back update). */
const FAILED_STEPS = new Set(["install", "migrate", "start", "verify", "harness"]);
const REASON_MAX_CHARS = 200;

/** Picks the sentence by what the engine guarantees for that state. */
function resultMessageKey({ action, state, steps = [], failedPhase, unrestoredDatabaseBackup }, canRollback) {
  const prefix = action === "rollback" ? "update.rollbackResult" : "update.result";
  if (state === "aborted") return `${prefix}.aborted`;
  // Not "your data is back": the database line under it says what is not
  if (state === "rolled_back" && unrestoredDatabaseBackup) return "update.result.restoredWithoutDatabase";
  if (state === "rolled_back") return FAILED_STEPS.has(failedPhase) ? "update.result.restoredAt" : "update.result.restored";
  // "failed": either the earlier state was put back, or restoring it failed and only the backup folder is certain.
  if (isRestoreBroken({ state, steps })) return canRollback ? `${prefix}.notRestored` : `${prefix}.notRestoredNoRollback`;
  return action === "rollback" ? "update.rollbackResult.kept" : "update.result.restored";
}

/** The database is not put back with the rest: name the backup that holds it. */
const databaseLine = ({ unrestoredDatabaseBackup }) => (unrestoredDatabaseBackup ? `<div class="result-note" style="margin-top:4px;">${t("update.result.databaseNotRestored", { name: esc(unrestoredDatabaseBackup) })}</div>` : "");

/** What a person using gbrain felt: how long the server was stopped, and the reason in one line (the whole text stays under Details). */
function restoredFactsHtml(result) {
  const reason = result.error.length > REASON_MAX_CHARS ? `${result.error.slice(0, REASON_MAX_CHARS)}...` : result.error;
  const reasonLine = result.state === "rolled_back" ? `<div class="muted mono" style="margin-top:4px;">${t("update.result.reason", { reason: esc(reason) })}</div>` : "";
  // Only a job that stopped the server has a number; an aborted update never did
  const seconds = Number.isFinite(result.serverDownMs) ? Math.max(1, Math.round(result.serverDownMs / 1000)) : null;
  const downtimeLine = seconds ? `<div class="muted" style="margin-top:4px;">${t("update.result.downtime", { seconds })}</div>` : "";
  const keptLine = result.replacedBrainDir ? `<div class="muted" style="margin-top:4px;">${t("update.result.replacedBrainKept")} <span class="mono">${esc(result.replacedBrainDir)}</span></div>` : "";
  return `${reasonLine}${downtimeLine}${keptLine}${databaseLine(result)}`;
}

/** The update stopped before changing anything: why, how to fix it, and the person's way past it. */
function databaseBackupHtml({ error, databaseBackup }) {
  const why = databaseBackup.reason ? t(`backup.reason.${databaseBackup.reason}`, databaseBackup.values) : t("update.result.databaseBackupFailed");
  const howToInstall = databaseBackup.reason === "noTools" ? `<div class="muted" style="margin-top:4px;">${t("update.result.installTools", databaseBackup.values)}</div>` : "";
  return `<div class="result-note" style="margin-top:6px;">${t("update.result.noDatabaseBackup")} ${esc(why)}</div>${howToInstall}
    <button id="gb-apply-without-backup" class="btn btn-sm" type="button" style="margin-top:6px;">${t("update.noDatabaseBackupBtn")}</button>
    <details style="margin-top:4px;"><summary class="muted">${t("update.resultDetails")}</summary><div class="mono muted">${esc(error)}</div></details>`;
}

export function gbrainResultHtml(lastResult, canRollback, isRestoreNeeded = isRestoreBroken(lastResult)) {
  if (!lastResult?.error) return "";
  if (lastResult.databaseBackup) return databaseBackupHtml(lastResult);
  if (lastResult.isRestoreChoiceNeeded) {
    return `<div class="result-note" style="margin-top:6px;">${t("update.result.chooseAfterInterrupt")}</div>${databaseLine(lastResult)}
    <details style="margin-top:4px;"><summary class="muted">${t("update.resultDetails")}</summary><div class="mono muted">${esc(lastResult.error)}</div></details>`;
  }
  if (lastResult.isWaitingForHolder || lastResult.linkedBrainProblem) {
    const waitingKey = lastResult.linkedBrainProblem ? `update.result.waitingForLinkedBrain.${lastResult.linkedBrainProblem}` : "update.result.waitingForHolder";
    return `<div class="result-note" style="margin-top:6px;">${t(waitingKey)}</div>
    <details style="margin-top:4px;"><summary class="muted">${t("update.resultDetails")}</summary><div class="mono muted">${esc(lastResult.error)}</div></details>`;
  }
  const broken = isRestoreNeeded
    ? `<div class="muted" style="margin-top:4px;">${t("update.autoPaused")}</div><button id="gb-report" class="btn btn-sm" type="button" style="margin-top:6px;">${t("update.sendFeedback")}</button>`
    : "";
  // Needed without a failed restore (the brain went missing later): say what to do, not what happened then
  const key = isRestoreNeeded && !isRestoreBroken(lastResult) ? (canRollback ? "update.result.notRestored" : "update.result.notRestoredNoRollback") : resultMessageKey(lastResult, canRollback);
  return `<div class="result-note" style="margin-top:6px;">${t(key, { step: FAILED_STEPS.has(lastResult.failedPhase) ? t(`update.result.step.${lastResult.failedPhase}`) : "" })}</div>${broken}${restoredFactsHtml(lastResult)}
    <details style="margin-top:4px;"><summary class="muted">${t("update.resultDetails")}</summary><div class="mono muted">${esc(lastResult.error)}</div></details>`;
}

/** Opens a feedback draft with the error filled in; the person reads and sends it, secrets are masked when the draft is built. */
export function bindGbrainResult(lastResult) {
  const withoutBackupButton = document.getElementById("gb-apply-without-backup");
  withoutBackupButton?.addEventListener("click", () => askBeforeUpdatingWithoutDatabaseBackup(withoutBackupButton));
  document.getElementById("gb-report")?.addEventListener("click", () => reportProblem({ title: t("update.reportTitle"), body: lastResult.error }));
}
