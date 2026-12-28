// Import of past conversations: the sessions AI tools kept on this PC become gbrain session pages (backfill-page.ts),
// written one at a time through the running server's put_page, skipping sessions already in gbrain; a checkpoint lets it resume.

import type { BackfillFailure, BackfillPreview, BackfillProgress, BackfillRange, BackfillStartRequest, BackfillState } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME, PRODUCT_NAME } from "../core/product.ts";
import { errorMessage } from "../core/errors.ts";
import { explainFailure } from "../core/failure-reason.ts";
import { hasSecret } from "../core/secrets.ts";
import type { FetchLike } from "../serve/probes.ts";
import { markPartial, readAutoSaveState } from "./auto-save-state.ts";
import { parseSession } from "./backfill-parse.ts";
import { pageRenderer, type SessionInfo } from "./backfill-page.ts";
import { offPeriodsOf } from "./off-time.ts";
import { savedPageSlug, saveSession } from "./save-session.ts";
import { backfillSource, type SessionRef } from "./backfill-sources/index.ts";
import { countOutcome, countSkippedLines, dropFailure, emptyCounts, hasGrownSinceImport, hasImpossibleNumbers, idleProgress, newProgress, readCheckpoint, recordFailure, resolveFailure, writeCheckpoint, type SessionStamps } from "./backfill-state.ts";
import { collectSessions, discoverBackfillProfiles } from "./backfill-profiles.ts";
import { buildPreview } from "./backfill-preview.ts";
import { loadSessionRows } from "./captures.ts";
import type { McpClient } from "./mcp-client.ts";
import { localMcp } from "./mcp-local.ts";
import { isHeldByGbrainCapture, PUT_TIMEOUT_MS, MIN_PAUSE_MS, MAX_PAUSE_MS, WAIT_MS, MAX_REFUSED_IN_A_ROW, MAX_TRIES, SessionReadError, SAVE_EVERY_MS, DAY, BackfillDeps, PreviewRequest, checkDay, minusDays, retentionFrom, rangeOf, inRange, isTemporary, isSameSession, pageHoldsSession, Attempt, Outcome, titleOf } from "./backfill-support.ts";

export class BackfillService {
  private progress: BackfillProgress;
  private doneIds = new Set<string>();
  private stamps: SessionStamps = { empty: {}, imported: {} };
  /** What the screen showed before a retry of the failures began; it ends back in that state. */
  private restore: { state: BackfillState; message: string | null } = { state: "done", message: null };
  private active: Promise<void> | null = null;
  private abort: AbortController | null = null;
  private lastSave = 0;
  /** When this run of the loop began and how many sessions were done then (the estimate counts only this run's speed). */
  private runMark = { at: 0, done: 0 };
  private isDisposed = false;
  private timer: Timer | undefined;
  /** True while start() checks the request: the loop is not alive yet, but no second start or resume may begin. */
  private isStarting = false;

  constructor(private readonly deps: BackfillDeps) {
    const saved = readCheckpoint(deps.requestCtx());
    this.progress = idleProgress();
    if (saved) {
      this.progress = hasImpossibleNumbers(saved.progress) ? idleProgress() : saved.progress;
      if (this.progress !== saved.progress) this.log("backfill checkpoint repaired (numbers did not add up)");
      this.doneIds = new Set(saved.doneIds);
      this.stamps = saved.stamps;
      this.progress.retry = null;
      // The previous run went away in the middle of an import: it continues by itself (the user asked for it), so it shows as waiting.
      if (this.progress.state === "running" || this.progress.state === "paused") Object.assign(this.progress, { state: "paused", message: m("backfill.resumeAfterRestart", { product: DISPLAY_NAME }) });
      else if (this.progress.state === "stopping") this.progress.state = "stopped";
    }
  }

  private log(line: string): void {
    this.deps.log?.(line);
  }

  /** What an import would bring in: per profile and in total, for the range and the profiles asked for. */
  preview(request: PreviewRequest = {}): Promise<BackfillPreview> {
    return buildPreview(this.deps.requestCtx(), request, this.stamps);
  }

  getProgress(): BackfillProgress {
    const progress = structuredClone(this.progress);
    for (const failure of progress.failures) {
      const { text, hint } = explainFailure(failure.reason);
      Object.assign(failure, { text, hint });
    }
    return progress;
  }

  /** Starts an import of the chosen profiles and range (a new one, not a continuation: finished sessions are skipped by themselves). */
  async start(request: BackfillStartRequest): Promise<BackfillProgress> {
    this.assertIdle();
    this.isStarting = true;
    clearTimeout(this.timer);
    try {
      const ctx = this.requireReady();
      if (!Array.isArray(request.profileIds) || !request.profileIds.length || request.profileIds.some((id) => typeof id !== "string")) throw new DockError("bad_request", m("backfill.pickItems"));
      const { range } = rangeOf(ctx, request.from, request.to);
      const known = new Set((await discoverBackfillProfiles(ctx)).map((profile) => profile.id));
      const unknown = request.profileIds.filter((id) => !known.has(id));
      if (unknown.length) throw new DockError("bad_request", m("backfill.unknownItems"));
      this.doneIds = new Set();
      this.progress = newProgress([...new Set(request.profileIds)], range, ctx.now().toISOString(), request.isOffTimeSkipped === true);
      this.launch();
      return this.getProgress();
    } catch (error) {
      // A rejected start leaves an interrupted import waiting: its resume is set up again.
      if (this.progress.state === "paused") this.resumeIfInterrupted();
      throw error;
    } finally {
      this.isStarting = false;
    }
  }

  /** Throws while an import runs or a start is being checked. */
  private assertIdle(): void {
    if (this.active || this.isStarting) throw new DockError("already_running", m("backfill.alreadyRunning"));
  }

  /** The config of this request; throws when gbrain is not set up or saving sessions is off. */
  private requireReady(): Ctx {
    const ctx = this.deps.requestCtx();
    if (!hasSecret(ctx, "mcp-token")) throw new DockError("gbrain_unreachable", m("backfill.notSetUp"), m("backfill.notSetUpHint"));
    if (!ctx.config.capture.sessions) throw new DockError("capture_disabled", m("backfill.captureOff"), m("backfill.captureOffHint"));
    return ctx;
  }

  /** Tries only the recorded failures again, in the background; the counts of the finished import stay and move as sessions settle. */
  async retryFailed(): Promise<BackfillProgress> {
    this.assertIdle();
    const ctx = this.requireReady();
    if (!this.progress.failures.length) throw new DockError("bad_request", m("backfill.noFailed"));
    this.beginRetry(ctx);
    return this.getProgress();
  }

  private beginRetry(ctx: Ctx): void {
    this.restore = { state: this.progress.state, message: this.progress.message };
    this.progress.startedAt = ctx.now().toISOString();
    this.progress.retry = { total: this.progress.failures.length, done: 0 };
    this.launch("retry");
  }

  /** Asks the running import to stop after the page it is writing; false when none runs. */
  stop(): boolean {
    if (!this.active || !this.abort) {
      clearTimeout(this.timer);
      if (this.progress.state === "paused") this.finish("stopped", null);
      return false;
    }
    this.progress.state = "stopping";
    this.abort.abort();
    return true;
  }

  /** At start: an import that was going (or waiting for gbrain) when the app went away continues; failures an earlier run left are checked again. */
  resumeIfInterrupted(delayMs = 45_000): void {
    if (this.active || this.isStarting || !this.progress.profileIds.length) return;
    const isInterrupted = this.progress.state === "paused";
    if (!isInterrupted && !(this.progress.failures.length && ["done", "stopped", "failed"].includes(this.progress.state))) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.isDisposed || this.active || this.isStarting) return;
      if (isInterrupted) this.launch("import");
      else if (this.canRun()) this.beginRetry(this.deps.requestCtx());
    }, delayMs);
    this.timer.unref?.();
  }

  private canRun(): boolean {
    try {
      this.assertIdle();
      this.requireReady();
      return true;
    } catch {
      // Not set up, or saving sessions is off: the failures stay for the user's retry.
      return false;
    }
  }

  /** The app is shutting down: the loop ends and the checkpoint stays "going", so the next start continues. */
  async dispose(): Promise<void> {
    this.isDisposed = true;
    clearTimeout(this.timer);
    this.abort?.abort();
    // A page being written finishes first, but a slow server does not hold the shutdown.
    await Promise.race([this.active, Bun.sleep(15_000)]);
  }

  private launch(mode: "import" | "retry" = "import"): void {
    if (this.active) throw new DockError("already_running", m("backfill.alreadyRunning"));
    clearTimeout(this.timer);
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.progress.state = "running";
    this.progress.message = null;
    this.progress.finishedAt = null;
    this.active = (mode === "retry" ? this.runRetry(signal) : this.run(signal))
      .catch((error) => {
        // Anything unexpected stops the import with the reason on screen; the user starts it again.
        this.log(`backfill failed: ${errorMessage(error)}`);
        this.fail(m("backfill.crashed", { error: errorMessage(error) }));
      })
      .finally(() => {
        this.active = null;
        this.abort = null;
      });
  }

  /** Stopped by an error: not resumed by itself, the screen offers the start button again. */
  private fail(message: string): void {
    this.finish("failed", message);
  }

  private finish(state: BackfillState, message: string | null): void {
    this.progress.state = state;
    this.progress.message = message;
    this.progress.current = null;
    this.progress.retry = null;
    this.progress.etaAt = null;
    this.progress.finishedAt = this.deps.requestCtx().now().toISOString();
    this.save(true);
  }

  private save(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastSave < SAVE_EVERY_MS) return;
    this.lastSave = now;
    try {
      writeCheckpoint(this.deps.requestCtx(), this.progress, this.doneIds, this.stamps);
    } catch (error) {
      // The import goes on; a locked state folder only means a restart would redo the sessions it cannot remember (they are skipped as already imported).
      this.log(`backfill checkpoint not saved: ${errorMessage(error)}`);
    }
  }

  private async sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    await promise;
  }
  /** Waits until the gbrain server answers (a maintenance step may have stopped it for a while). */
  private async waitForServer(signal: AbortSignal): Promise<void> {
    if (!this.deps.isServerUp || this.deps.isServerUp()) return;
    this.progress.message = m("backfill.serverPaused");
    while (!signal.aborted && !this.deps.isServerUp()) await this.sleep(2000, signal);
    this.progress.message = null;
  }

  private async client(ctx: Ctx): Promise<McpClient> {
    const mcp = await localMcp(ctx, ctx.config, this.deps.fetch, PUT_TIMEOUT_MS);
    if (!mcp) throw new DockError("gbrain_unreachable", m("backfill.notSetUp"));
    return mcp;
  }

  private count(ref: SessionRef, kind: "imported" | "existing" | "empty" | "failed"): void {
    countOutcome(this.progress, this.doneIds, this.stamps, this.runMark, ref, kind, (line) => this.log(line));
    this.save();
  }

  /** One session: written, or skipped as already there or empty. Throws SessionReadError when the file cannot be read, other errors when gbrain refuses or cannot be reached. */
  private async handle(ref: SessionRef, ctx: Ctx, mcp: McpClient, existingIds: Set<string>, isRecheck: boolean): Promise<Outcome> {
    const isOffSkipped = this.progress.isOffTimeSkipped === true;
    // A page that leaves turns out still has something to add when they are asked for
    const hasMore = !isOffSkipped && readAutoSaveState(ctx).partialIds.includes(ref.sessionId);
    if (existingIds.has(ref.sessionId) && !hasMore && !hasGrownSinceImport(ref, this.stamps.imported)) return "existing";
    let session: SessionInfo;
    try {
      session = countSkippedLines(this.progress, ref, await parseSession(ref), (line) => this.log(line));
    } catch (error) {
      throw new SessionReadError(errorMessage(error));
    }
    const whole = pageRenderer(ctx.config)(ref.slugTool, session);
    if (!whole) return "empty";
    const slug = savedPageSlug(ctx, ref.slugTool, session);
    // A session that failed before may have been saved after all (gbrain answered late): its page is not written again.
    if (isRecheck && !backfillSource(ref.tool).isImportOnly && (await pageHoldsSession(mcp, slug, ref.sessionId))) return "existing";
    if (!hasMore && (await isHeldByGbrainCapture(mcp, ref.tool, ref.sessionId, ref.startedAt))) return "existing";
    // A page of another session under the same name is a failure, not "already there"
    if (!(await isSameSession(mcp, slug, ref.sessionId))) throw new SessionReadError(m("backfill.nameTaken", { slug }));
    this.progress.current = { tool: ref.slugTool, title: titleOf(whole.content) };
    const saved = await saveSession(ctx, mcp, ref.slugTool, session, isOffSkipped ? offPeriodsOf(ctx, ref.tool) : [], !isOffSkipped, `${PRODUCT_NAME}-backfill`);
    if (saved) markPartial(ctx, ref.sessionId, saved.hasSkipped);
    // Nothing written because of the off time is not "empty": a later import with it still finds the conversation
    return saved?.isWritten ? "imported" : "existing";
  }

  /** One session until it is settled: a stopped or slow gbrain is waited for, then how it ended is returned. */
  private async attempt(ref: SessionRef, ctx: Ctx, mcp: McpClient, existingIds: Set<string>, signal: AbortSignal, isRecheck: boolean): Promise<Attempt> {
    let waits = 0;
    let tries = 0;
    for (;;) {
      await this.waitForServer(signal);
      if (signal.aborted) return null;
      try {
        const kind = await this.handle(ref, ctx, mcp, existingIds, isRecheck);
        if (!signal.aborted) {
          this.progress.state = "running";
          this.progress.message = null;
        }
        return { kind };
      } catch (error) {
        // A refused or failed try: a stopped server is waited for, anything else is classified below.
        const isServerUp = this.deps.isServerUp?.() ?? true;
        // The server answering badly while it is up is tried three times for one session; a server that is down is waited for without limit.
        if (!isTemporary(error) || (isServerUp && ++tries >= MAX_TRIES)) return { error };
        if (!signal.aborted) {
          this.progress.state = "paused";
          this.progress.message = m("backfill.noAnswer");
        }
        const waitList = this.deps.retryWaitMs ?? WAIT_MS;
        await this.sleep(waitList[Math.min(waits++, waitList.length - 1)], signal);
      }
    }
  }

  /** Pace: a page that took long means a busy server; the pause lets searches and live saves through. A skipped session only yields to the other work of the app. */
  private async pace(started: number, hasWritten: boolean, signal: AbortSignal): Promise<void> {
    const [shortest, longest] = this.deps.pauseMs ?? [MIN_PAUSE_MS, MAX_PAUSE_MS];
    await this.sleep(hasWritten ? Math.min(longest, Math.max(shortest, (Date.now() - started) / 2)) : 0, signal);
  }

  /** Goes through the recorded failures once more: a session whose page is in gbrain by now is "already there", a session file that is gone leaves the count, the others are tried again. */
  private async settleFailures(ctx: Ctx, mcp: McpClient, signal: AbortSignal): Promise<void> {
    const pending = [...this.progress.failures];
    if (!pending.length) return;
    const refs = await collectSessions(ctx, this.progress);
    const bySession = new Map(refs.map((ref) => [ref.sessionId, ref]));
    const byPath = new Map(refs.map((ref) => [ref.path, ref]));
    const existingIds = new Set(loadSessionRows(ctx)?.rows.map((row) => row.sessionId));
    const retry = { total: pending.length, done: 0 };
    this.progress.retry = retry;
    this.log(`backfill: checking ${pending.length} failed session(s) again`);
    for (const failure of pending) {
      if (signal.aborted) break;
      const ref = (failure.sessionId ? bySession.get(failure.sessionId) : undefined) ?? byPath.get(failure.title);
      if (!ref) dropFailure(this.progress, failure);
      else {
        const started = Date.now();
        const ended = await this.attempt(ref, ctx, mcp, existingIds, signal, true);
        if (ended === null) break;
        if ("kind" in ended) resolveFailure(this.progress, this.stamps, ref, failure, ended.kind);
        else Object.assign(failure, { reason: errorMessage(ended.error), sessionId: ref.sessionId, profileId: ref.profileId });
        await this.pace(started, "kind" in ended && ended.kind === "imported", signal);
      }
      retry.done++;
      this.save();
    }
    this.progress.retry = null;
  }

  private async runRetry(signal: AbortSignal): Promise<void> {
    const ctx = this.deps.requestCtx();
    const mcp = await this.client(ctx);
    this.save(true);
    await this.settleFailures(ctx, mcp, signal);
    if (this.isDisposed) return this.save(true);
    this.finish(this.restore.state, this.restore.message);
    this.log(`backfill retry ended: ${this.progress.failures.length} failed left`);
  }

  private async run(signal: AbortSignal): Promise<void> {
    const ctx = this.deps.requestCtx();
    const mcp = await this.client(ctx);
    const refs = await collectSessions(ctx, this.progress);
    const todo = refs.filter((ref) => !this.doneIds.has(ref.sessionId));
    this.progress.total = this.progress.done + todo.length;
    const existingIds = new Set(loadSessionRows(ctx)?.rows.map((row) => row.sessionId));
    const perProfileTotal = new Map<string, number>();
    for (const ref of refs) perProfileTotal.set(ref.profileId, (perProfileTotal.get(ref.profileId) ?? 0) + 1);
    for (const [id, total] of perProfileTotal) (this.progress.perProfile[id] ??= emptyCounts()).total = total;
    this.runMark = { at: Date.now(), done: this.progress.done };
    this.save(true);
    this.log(`backfill started: ${todo.length} session(s) of ${this.progress.profileIds.length} profile(s)`);
    // Failures a stopped or interrupted import kept are checked first: their pages may be in gbrain by now.
    await this.settleFailures(ctx, mcp, signal);
    let refused = 0;
    for (const ref of todo) {
      if (signal.aborted) break;
      const started = Date.now();
      const ended = await this.attempt(ref, ctx, mcp, existingIds, signal, false);
      if (ended === null) break;
      let hasWritten: boolean;
      if ("kind" in ended) {
        refused = 0;
        hasWritten = ended.kind === "imported";
        this.count(ref, ended.kind);
      } else {
        recordFailure(this.progress, ref, errorMessage(ended.error), (line) => this.log(line));
        this.count(ref, "failed");
        hasWritten = !(ended.error instanceof SessionReadError);
        // A file that cannot be read is that file's problem; only gbrain's refusals count toward stopping the import.
        if (hasWritten) refused++;
      }
      if (refused >= MAX_REFUSED_IN_A_ROW) return this.fail(m("backfill.refused", { reason: this.progress.failures[this.progress.failures.length - 1]?.reason ?? "" }));
      await this.pace(started, hasWritten, signal);
    }
    if (!signal.aborted && !this.isDisposed) await this.settleFailures(ctx, mcp, signal);
    if (this.isDisposed) return this.save(true);
    this.finish(signal.aborted ? "stopped" : "done", null);
    this.log(`backfill ${this.progress.state}: ${this.progress.imported} imported, ${this.progress.existing} already there, ${this.progress.empty} empty, ${this.progress.failed} failed`);
  }
}
