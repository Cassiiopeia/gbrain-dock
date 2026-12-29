// Server text fields assets/ui may print as they are, by why that is all right. scripts/check-server-text.ts reads this:
// a read that is not here must say a reason code through saidReason, and a line nothing prints any more is an error.

export const UI_TEXT_READS: Record<string, string[]> = {
  // The server words it in the screen's language (m() or a `said` field) before it answers
  server: ["step.manual", "step.detail", "item.detail", "item.problem", "outcome.detail", "result.detail", "component.detail", "component.note", "healthItem.detail", "row.note", "alert.detail", "serve.detail", "active.detail", "stage.detail", "embed.detail", "notice.hint", "item.notes", "plan.warnings", "step.reason", "step.summary", "stop.message", "progress.message", "view.recommendation.reason", "view.storage.reason", "candidate.reason", "entry.reason", "merge.reason", "ai.reason", "batch.reason", "giveUp.reason", "folder.error", "folder.reason", "counts.error", "item.error", "change.message", "creation.error", "plan.blockedBy.message", "view.error", "state.view.error"],
  // A code, which the page looks up in its own locales
  code: ["backup.reason", "databaseBackup.reason", "run.refusal.reason", "database.private.reason", "database.back.reason", "ui.server.run.error", "keptAsIs.problem", "status.keptAsIs.problem", "customSetup.problem", "view.warnings"],
  // The words of a failed call or of another program (GitHub, gbrain, PostgreSQL, the OS), shown as the detail of a translated line
  raw: ["lastResult.error", "result.error", "gbrain.lastCheckError", "updateState.error", "check.detail", "loss.message", "owed.reason", "view.statusError", "pull.error", "change.error", "run.error", "item.reason", "notice.reason", "checked.error", "entry.message", "captureResult.error", "foldersResult.error", "progress.error", "progress.error.message", "failure.reason"],
  // Set by the page itself (its own t() wording, a failed request already worded by failure-line, typed paths, a page constant)
  page: ["browse.error", "loadError.message", "reader.error", "state.error", "state.embedding.error", "state.manual", "payload.error", "CONCEPTS.summary"],
  // Data: part of a memory item
  data: ["item.hint", "hit.hint"],
  // A shell command or line to paste, with no sentence around it
  command: ["view.manual", "shellPath.manual"],
};
