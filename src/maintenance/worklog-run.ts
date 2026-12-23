// The worklog job itself: summarizes the changed sessions a few at a time, records and classifies failures, then prunes old raw pages.
// Page text, slugs and the state file are in worklog.ts.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { m } from "../core/i18n.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { inspectBrain } from "../core/brain.ts";
import { actionFor, classifyFailure } from "../core/failure-reason.ts";
import { redactText } from "../core/redact.ts";
import { summaryModel, summaryStamp } from "./summarizer.ts";
import { clearSessionFailure, FailureBreaker, isGivenUp, readFailureLedger, recordSessionFailure, writeFailureLedger } from "./summary-failure.ts";
import { contentRoot, localDate, minusDays, readSessions, readWorklogState, renderWorklogPage, RETENTION_REASON_PREFIX, truncateTranscript, worklogResultText, worklogSlug, writeWorklogState, type WorklogDeps, type WorklogResult } from "./worklog.ts";
import { recordWorklogOrigin } from "./worklog-origin.ts";
import { readKeptSessions } from "./session-keep.ts";
import { skipReasonOfStoredSession } from "./session-skip.ts";

/** Summarize changed sessions, then soft-delete raw pages of summarized sessions past the retention period. */
export async function runWorklog(ctx: Ctx, deps: WorklogDeps): Promise<WorklogResult> {
  const cfg = ctx.config.summarize;
  const progress = deps.progress ?? (() => {});
  const log = deps.log ?? (() => {});
  const today = localDate(ctx.now());
  // A brain made on another computer has no content folder here: there is nothing to summarize, not a fault
  const isWrittenElsewhere = inspectBrain(ctx).engine === "postgres" && !existsSync(join(ctx.gbrainHome, ".gbrain", "content"));
  const stored = (isWrittenElsewhere ? [] : readSessions(contentRoot(ctx), today)).filter((session) => !deps.onlyIds || deps.onlyIds.has(session.id));
  // Runs a tool started itself and greeting-only sessions are not sent to the model (they are listed by `sessions cleanup`)
  const kept = readKeptSessions(ctx);
  const sessions = stored.filter((session) => kept.has(session.id) || !skipReasonOfStoredSession(ctx.config, session));
  if (sessions.length < stored.length) log(`[Worklog] ${stored.length - sessions.length} session(s) skipped: no conversation of a person`);
  if (deps.newestFirst) sessions.sort((a, b) => (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0));
  const state = readWorklogState(ctx);
  const result: WorklogResult = { summarized: 0, unchanged: 0, pruned: 0, failures: [], text: "" };
  const track = deps.track;
  if (track) Object.assign(track, { total: sessions.length, done: 0, phase: "summarizing" });
  const ledger = readFailureLedger(ctx);
  const breaker = new FailureBreaker();
  deps.handled?.(0, sessions.length);
  let done = 0;
  let next = 0;
  let halted = false;
  const markHandled = () => {
    done++;
    if (track) track.done = done;
    deps.handled?.(done, sessions.length);
  };

  const handle = async (session: (typeof sessions)[number], position: number): Promise<void> => {
    progress(m("worklog.progress", { index: position, total: sessions.length }));
    if (track) track.current = { title: session.title };
    const hash = summaryStamp(session.transcript);
    try {
      if (hash === state.get(session.id)) {
        result.unchanged++;
        if (track) track.unchanged++;
        return;
      }
      if (!deps.retryGivenUp && isGivenUp(ledger, session.id, hash)) {
        if (track) track.givenUp++;
        return;
      }
      // A deleted page can leave its file behind: only sessions still alive in gbrain are summarized.
      const page = await deps.mcp.getPage(session.slugs[session.slugs.length - 1]);
      if (page === null || page.revision === null || page.revision === undefined) {
        result.unchanged++;
        if (track) track.unchanged++;
        return;
      }
      // Tokens, passwords and API keys pasted into a session go neither to the model nor into the stored summary.
      const mainModel = summaryModel(ctx);
      let usedModel = mainModel;
      const summary = redactText(await deps.summarize(redactText(truncateTranscript(session.transcript, cfg.maxTranscriptChars)), (model) => (usedModel = model)));
      if (track && usedModel !== mainModel) track.fallbackUsed++;
      const slug = worklogSlug(session);
      await deps.mcp.putPage(slug, renderWorklogPage(session, summary, usedModel));
      state.set(session.id, hash);
      writeWorklogState(ctx, state);
      const [, date, id] = slug.split("/");
      recordWorklogOrigin(ctx, `${date}/${id}`, { provider: ctx.config.ai.provider ?? "none", model: usedModel, at: ctx.now().toISOString() });
      result.summarized++;
      breaker.success();
      if (ledger[session.id]) {
        clearSessionFailure(ledger, session.id);
        writeFailureLedger(ctx, ledger);
      }
      if (track) {
        track.summarized++;
        track.created.push({ date, id, title: session.title });
      }
    } catch (e) {
      // One failing session must not stop the others; it is retried on the next run.
      const reason = errorMessage(e);
      const kind = classifyFailure(reason);
      log(`[Worklog] session ${session.id} summary failed (${kind}): ${reason}`);
      result.failures.push(`${session.title}: ${reason}`);
      if (track) {
        track.failed++;
        track.failures.push({ title: session.title, reason, kind, sessionId: session.id, stamp: hash });
      }
      recordSessionFailure(ledger, session.id, hash, kind, ctx.now());
      writeFailureLedger(ctx, ledger);
      // The same model-side problem again and again: the rest would only wait through the same timeouts.
      if (breaker.failure(kind) && !halted) {
        halted = true;
        const stop = { kind, message: reason, action: actionFor(kind) };
        if (track) track.stoppedBy = stop;
        result.failures.push(m("worklog.stopped", { action: stop.action }));
        log(`[Worklog] the same error (${kind}) repeated; this summary pass stops`);
      }
    } finally {
      markHandled();
    }
  };

  // A few sessions at a time: the model answers in minutes, so waiting for each one in turn takes hours for a backlog.
  const worker = async (): Promise<void> => {
    while (!halted && !deps.shouldStop?.()) {
      const position = next++;
      if (position >= sessions.length) return;
      await handle(sessions[position], position + 1);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(cfg.parallel, sessions.length)) }, worker));

  progress(m("worklog.prune"));
  if (track) Object.assign(track, { current: null, phase: "retention" });
  if (cfg.retentionDays > 0) {
    const cutoff = minusDays(today, cfg.retentionDays);
    for (const session of sessions) {
      const isSummarized = summaryStamp(session.transcript) === state.get(session.id);
      if (!isSummarized || !(session.lastDate < cutoff)) continue;
      try {
        for (const slug of session.slugs) await deps.mcp.deletePage(slug);
        result.pruned++;
        if (track) track.pruned++;
      } catch (e) {
        // Leave the rest of the session for the next run; report which one failed.
        result.failures.push(`${session.title} ${m("worklog.pruneFailed")}: ${errorMessage(e)}`);
        if (track) track.failures.push({ title: session.title, reason: `${RETENTION_REASON_PREFIX} ${errorMessage(e)}` });
      }
    }
  }
  result.text = worklogResultText(result);
  if (track) track.phase = "done";
  return result;
}
