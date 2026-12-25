// Turns issues left after an automatic run into plain wording: what happened, whether it is fine, what to do.
// Resumable issues (e.g. search preparation interrupted) do not look like failures; the user's next step is shown as a button.

import { esc } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";

/** Turns one issue line into user wording. kind: resume (continue), retry (run again), folder (check folder), log (check log). */
// The engine writes these lines in the app's language, so the words come from the locale
const TIMED_OUT = new RegExp(t("runAdvice.timedOutWords"), "i");

export function explainIssue(issue) {
  // A rerun does not fix it: the reason is shown with a way to the settings
  const blocked = /^embed-blocked: (.+)$/.exec(issue);
  if (blocked) return { kind: "settings", text: blocked[1] };
  // What the engine printed for a failed import: several lines are said in words (the output stays in the log), one line is shown
  const output = /^import output: ([\s\S]*)$/.exec(issue);
  if (output) return { kind: "log", text: output[1].includes("\n") ? t("folders.importProblem") : output[1] };
  if (/^embed: /.test(issue)) {
    return { kind: "resume", text: t("runAdvice.embedInterrupted") };
  }
  // The words are only for runs saved before the engine marked these lines
  if (/^import-timeout: /.test(issue) || (/^import: /.test(issue) && TIMED_OUT.test(issue))) {
    return { kind: "retry", text: t("runAdvice.importTimedOut") };
  }
  const missing = /^import: folder not found: (.+?)(?: \([^)]*\))?$/.exec(issue);
  if (missing) return { kind: "folder", text: t("runAdvice.folderMissing", { path: missing[1] }) };
  if (issue.startsWith("summary:")) return { kind: "retry", text: t("runAdvice.summaryFailed", { detail: issue.slice("summary:".length).trim() }) };
  return { kind: "log", text: issue };
}

/** True when every given issue is resumable. The run then shows as interrupted, not failed. */
export function isOnlyResumable(issues) {
  return issues.length > 0 && issues.every((issue) => explainIssue(issue).kind === "resume");
}

/** Turns a stage card cause code (exit 1 etc.) into user wording. */
export function stageDetailText(stage) {
  if (stage.state === "failed" && stage.id === "embed" && !stage.isBlocked) return t("runAdvice.stoppedResumable");
  return stage.detail ?? "";
}

function actionButtons(kinds) {
  const run = kinds.has("resume") || kinds.has("retry");
  const parts = [];
  if (run) parts.push(`<button class="btn btn-primary btn-sm" type="button" data-run-again>${icon("refresh", { size: 15 })}<span>${t("runAdvice.runAgain")}</span></button>`);
  if (kinds.has("folder")) parts.push(`<button class="btn btn-sm" type="button" data-nav-view="folders">${icon("folders", { size: 15 })}<span>${t("runAdvice.openIndex")}</span></button>`);
  if (kinds.has("settings")) parts.push(`<button class="btn btn-sm" type="button" data-nav-view="settings">${icon("wrench", { size: 15 })}<span>${t("runAdvice.openSettings")}</span></button>`);
  if (kinds.has("log")) parts.push(`<button class="btn btn-sm" type="button" data-nav-view="logs">${icon("list", { size: 15 })}<span>${t("runAdvice.viewLogs")}</span></button>`);
  return parts.length ? `<div class="row advice-actions" style="gap:8px;margin-top:10px;flex-wrap:wrap;">${parts.join("")}</div>` : "";
}

/** Explanation of remaining issues plus action buttons (empty string when none). */
export function adviceHtml(issues) {
  const items = issues.map(explainIssue);
  if (!items.length) return "";
  const title = isOnlyResumable(issues) ? t("runAdvice.titleResume") : t("runAdvice.titleCheck");
  return `<div class="sum-block sum-advice"><strong>${title}</strong><ul>${items.map((item) => `<li>${esc(item.text)}</li>`).join("")}</ul>${actionButtons(new Set(items.map((item) => item.kind)))}</div>`;
}

/** One-line summary in the same wording. */
export function adviceLine(issues) {
  return issues.map((issue) => explainIssue(issue).text).join(" ");
}

/** Wires the buttons in the advice area: run again clicks the page's run button, navigation buttons open the matching view. */
export function bindAdvice(root, navigate) {
  for (const button of root.querySelectorAll("[data-run-again]")) button.addEventListener("click", () => (document.getElementById("ses-run-summarize") ?? document.getElementById("ingest-all"))?.click());
  for (const button of root.querySelectorAll("[data-nav-view]")) button.addEventListener("click", () => navigate(button.dataset.navView));
}
