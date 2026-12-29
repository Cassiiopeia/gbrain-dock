// One maintenance run: a queue job that stops the server to import changed document folders and
// embed stale chunks, then the session summaries (worklog), written through the running server's MCP endpoint.
// Runs never overlap: a trigger while one runs is refused (manual) or skipped (schedule).

import { isBrainDatabaseOff } from "../database/private-server.ts";
import { readBrainEmbedding } from "../onboarding/embedding-choice.ts";
import { readLastRun, touchesScope, writeLastRun } from "./last-runs.ts";
import { type AppConfig } from "../core/config.ts";
import { DockError, type MaintenanceRun, type MaintenanceStatus, type MaintenanceStep, type MaintenanceStepName } from "../core/contract.ts";
import type { SummarizeProgress } from "../core/maintenance-progress.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { localMcp } from "./mcp-local.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { statSync } from "node:fs";
import { join } from "node:path";
import type { MaintenanceQueue } from "../serve/queue.ts";
import { embedProgress, progressText } from "./progress-eta.ts";
import { unreadableText } from "./folder-read.ts";
import { changedTargets, EMBED_ARGS, hasLeftOut, holdBack, ingestTargets, maintenanceLogPath, markFailed, noteLeftOutPages, markImported, markUnchanged, markUnreadable, runCliStep, runImportStep } from "./ingest.ts";
import type { McpClient } from "./mcp-client.ts";
import { nextRunAt } from "./schedule.ts";
import { ensureSources } from "./sources.ts";
import { makeSummarizer, withFormatCheck, type Summarizer } from "./summarizer.ts";
import { failedSessionIds, reconcileSummaryFailures } from "./summary-failure-reconcile.ts";
import { runWorklog, WORKLOG_FAILURE_PREFIX, worklogStatePath } from "./worklog.ts";
import { m } from "../core/i18n.ts";
import { llmReady } from "../core/llm.ts";

export const ALL_STEPS: MaintenanceStepName[] = ["import", "embed", "summarize"];

/** The requested steps (all by default) without the embed pass while embeddings are off. */
export function stepsToRun(config: Pick<AppConfig, "ai">, requested: MaintenanceStepName[] | undefined): MaintenanceStepName[] {
  return (requested ?? ALL_STEPS).filter((step) => step !== "embed" || config.ai.isEmbeddingEnabled);
}

// A copied brain can still have embeddings disabled even when the Dock defaults say otherwise.
function activeSteps(ctx: Ctx, requested: MaintenanceStepName[] | undefined) {
  const planned = stepsToRun(ctx.config, requested);
  return planned.includes("embed") && readBrainEmbedding(ctx)?.isDisabled ? planned.filter((step) => step !== "embed") : planned;
}

/** Output of a crashed embedding model on a GPU driver problem (llama-server died: stack overrun, Vulkan queue error). */
const GPU_CRASH = /0xc0000409|vkQueueSubmit|llama-server process has terminated/;

/** Exit code of `gbrain embed` when its own wall-clock budget ended the pass; a rerun continues. */
const EMBED_BUDGET_EXIT = 11;

/** A background summary pass stops after this long; the next pass goes on, so a backlog of thousands of imported sessions never holds the queue for hours. */
const BACKGROUND_SUMMARY_BUDGET_MS = 20 * 60_000;

export interface MaintenanceDeps {
  queue: MaintenanceQueue;
  gbrain?: GbrainRunner;
  /** MCP client for the summaries; null when gbrain-dock holds no MCP token. */
  mcp?: (config: AppConfig) => Promise<McpClient | null>;
  summarizer?: (ctx: Ctx) => Summarizer;
  log?: (line: string) => void;
  /** Resolves when the gbrain server answers (the summaries go through its MCP endpoint); the server was just started after a stopped-server step. */
  serverReady?: () => Promise<void>;
  /** Switches Ollama to CPU-only and restarts it (called once when the embedding model crashed on the GPU); resolves when it answers again. */
  useCpuOnly?: () => Promise<void>;
}

export interface RunRequest {
  trigger: MaintenanceRun["trigger"];
  steps?: MaintenanceStepName[];
  /** Import only this source's folders. */
  source?: string;
  /** Import only this docs folder (a docsFolders path, or one folder a "*" pattern expanded to). */
  folder?: string;
  /** Summarize only these sessions (a retry of the failed ones). */
  sessionIds?: string[];
}

export class MaintenanceRunner {
  private current: MaintenanceRun | null = null;
  private abort: AbortController | null = null;
  private isIngestWaiting = false;
  private last: MaintenanceRun | null = null;
  /** What the last run's failures were checked against: its start and the stamp of worklog-state.json. */
  private reconciledKey = "";
  private readonly log: (line: string) => void;

  constructor(private readonly ctx: Ctx, private readonly deps: MaintenanceDeps) {
    this.log = deps.log ?? (() => {});
  }

  private freshCtx(): Ctx {
    return withSavedConfig(this.ctx);
  }

  /** Made for each use: its environment (Ollama address, proxy) comes from the settings saved now. */
  private get gbrain(): GbrainRunner {
    return this.deps.gbrain ?? makeGbrainRunner(this.freshCtx());
  }

  status(): MaintenanceStatus {
    const { config } = this.freshCtx();
    const next = nextRunAt(config.schedule, this.ctx.now());
    const last = this.lastRun();
    return {
      schedule: { enabled: config.schedule.enabled, days: config.schedule.days, times: config.schedule.times, nextRunAt: next ? next.toISOString() : null },
      summarize: { enabled: config.summarize.enabled, provider: config.ai.provider ?? "none", model: config.ai.model, retentionDays: config.summarize.retentionDays },
      running: this.current ? structuredClone(this.current) : null,
      last: last ? structuredClone(last) : null,
      kept: { index: readLastRun(this.ctx, "index"), summary: this.keptSummary() },
    };
  }

  /** The last run that summarized, without the failures resolved since. */
  private keptSummary(): MaintenanceRun | null {
    const run = readLastRun(this.ctx, "summary");
    if (run?.summarize?.failures.length) reconcileSummaryFailures(this.freshCtx(), run);
    return run;
  }

  /** The last run without the failures that are resolved (the session was summarized since); re-read only when a run or worklog-state.json changed. */
  private lastRun(): MaintenanceRun | null {
    const last = this.last ?? readLastRun(this.ctx);
    if (!last?.summarize?.failures.length) return last;
    let stamp = 0;
    try {
      stamp = statSync(worklogStatePath(this.ctx)).mtimeMs;
    } catch {
      // No state file yet: nothing was summarized, so nothing is resolved.
    }
    const key = `${last.startedAt}|${stamp}`;
    if (key === this.reconciledKey) return last;
    this.reconciledKey = key;
    if (reconcileSummaryFailures(this.freshCtx(), last)) {
      this.last = last;
      writeLastRun(this.ctx, last);
    }
    return last;
  }

  get isRunning(): boolean {
    return this.current !== null;
  }

  /** Indexes changed folders now, or when the current run ends (folders added during it). */
  ingestWhenFree(): void {
    if (!(this.isIngestWaiting = this.current !== null)) this.start({ trigger: "manual", steps: ["import", "embed"] });
  }

  /** Stops the run in progress: the gbrain command running now is ended, later steps are skipped. False when nothing runs. */
  cancel(): boolean {
    if (!this.current || !this.abort) return false;
    [this.current.cancelled, this.isIngestWaiting] = [true, false]; // stopping drops the follow-up run too
    this.abort.abort();
    this.log("maintenance run stopped by the user");
    return true;
  }

  /** Summarizes again only the sessions the last run failed on; refused when none is left. */
  retrySummaryFailures(): { run: MaintenanceRun; done: Promise<MaintenanceRun> } {
    const last = this.lastRun();
    const sessionIds = [...failedSessionIds(last && touchesScope(last, "summary") ? last : this.keptSummary())];
    if (!sessionIds.length) throw new DockError("bad_request", m("runner.noFailedSessions"));
    return this.start({ trigger: "manual", steps: ["summarize"], sessionIds });
  }

  /** Start a run in the background; the returned promise settles when the whole run ends. */
  start(request: RunRequest): { run: MaintenanceRun; done: Promise<MaintenanceRun> } {
    if (isBrainDatabaseOff(this.ctx)) throw new DockError("gbrain_unreachable", m("database.offByUser"));
    if (this.current) throw new DockError("already_running", `a maintenance run started at ${this.current.startedAt} is still running`, "wait for it to finish (gbrain-dock maintenance)");
    const isSummaryOnly = request.steps?.length === 1 && request.steps[0] === "summarize";
    if (request.trigger === "manual" && isSummaryOnly && !this.freshCtx().config.summarize.enabled) throw new DockError("bad_request", m("runner.summaryOff"));
    if (request.trigger === "manual" && isSummaryOnly && !llmReady(this.ctx)) throw new DockError("bad_request", m("runner.summaryNoAi"));
    const run: MaintenanceRun = { trigger: request.trigger, startedAt: this.ctx.now().toISOString(), finishedAt: null, steps: [], issues: [], planned: activeSteps(this.freshCtx(), request.steps) };
    this.current = run;
    this.abort = new AbortController();
    const done = this.execute(run, request)
      .catch((e) => {
        // Every step reports its own failure; this only catches a bug between steps so the run still closes.
        run.issues.push(`maintenance: ${errorMessage(e)}`);
      })
      .finally(() => {
      run.finishedAt = this.ctx.now().toISOString();
      this.last = run;
      writeLastRun(this.ctx, run);
      this.current = null;
      this.abort = null;
      this.log(`maintenance run finished: ${stepsText(run.steps)}${run.issues.length ? `; issues: ${run.issues.join(" | ")}` : ""}`);
      if (this.isIngestWaiting) this.ingestWhenFree();
    });
    return { run: structuredClone(run), done: done.then(() => structuredClone(run)) };
  }

  private async execute(run: MaintenanceRun, request: RunRequest): Promise<void> {
    const ctx = this.freshCtx();
    const steps = new Set(activeSteps(ctx, request.steps));
    const logPath = maintenanceLogPath(ctx);
    this.log(`maintenance run started (${request.trigger}: ${[...steps].join(", ")})`);

    if (steps.has("import") || steps.has("embed")) {
      try {
        await this.cliJob(ctx, run, steps, request, logPath);
      } catch (e) {
        // The queue already restarted the server; the failure is part of this run's report.
        run.issues.push(`server: ${errorMessage(e)}`);
      }
    }
    if (steps.has("summarize") && !run.cancelled) await this.summarizeStep(ctx, run, request.sessionIds);
  }

  /** The part that needs the brain to itself: one queue job, so the server stops once for every import and the embed. */
  private async cliJob(ctx: Ctx, run: MaintenanceRun, steps: Set<MaintenanceStepName>, request: RunRequest, logPath: string): Promise<void> {
    const plan = steps.has("import") ? changedTargets(ctx, ingestTargets(ctx.config, { source: request.source, folder: request.folder })) : { changed: [], unchanged: [], missing: [], unreadable: [] };
    run.importing = plan.changed.map(({ source, folder }) => ({ source, folder }));
    markUnchanged(ctx, plan.unchanged);
    for (const target of plan.missing) {
      // The folder list shows it as missing; a folder that is gone is not a problem of this run.
      markFailed(ctx, target, m("runner.01"));
    }
    for (const target of plan.unreadable) {
      const reason = unreadableText(target.unreadable);
      markUnreadable(ctx, target, reason, { partFingerprint: target.partFingerprint });
      const step = pushStep(run, "import");
      step.result = "failed";
      step.detail = `${target.source}: ${target.folder}`;
      run.issues.push(`${target.folder}: ${reason}`);
    }
    if (steps.has("import") && !plan.changed.length && !plan.unreadable.length) {
      const step = pushStep(run, "import");
      step.result = "skipped";
      step.detail = plan.unchanged.length ? m("runner.noChanges", { count: plan.unchanged.length }) : m("runner.noFolders");
    }
    if (!plan.changed.length && !steps.has("embed") && !hasLeftOut(plan)) return;

    const { importTimeoutMinutes, embedTimeoutMinutes, stallMinutes } = ctx.config.ingest;
    const stallMs = stallMinutes * 60_000;
    const importFailures: string[] = [];
    // Files that got in although their folder failed make the job partial, not failed
    let importedFiles = 0;
    const { result } = this.deps.queue.submit({
      kind: "maintenance",
      label: `${plan.changed.length ? `import ${plan.changed.length} folder(s)` : "no import"}${steps.has("embed") ? " + embed" : ""}`,
      run: async () => {
        const signal = this.abort?.signal;
        if (plan.changed.length) {
          // gbrain refuses an import into a source it does not know (unknown_source), so the sources the folders name are created first.
          const sources = await ensureSources(ctx, this.gbrain, plan.changed.map((target) => target.source));
          if (sources.created.length) this.log(`created gbrain source(s): ${sources.created.join(", ")}`);
          if (sources.issue) run.issues.push(sources.issue);
        }
        for (const target of plan.changed) {
          if (signal?.aborted) break;
          const step = pushStep(run, "import");
          if (holdBack(ctx, run.issues, step, target)) continue;
          const importOnce = () => runImportStep(ctx.config, target, (args) => runCliStep(this.gbrain, "import", args, importTimeoutMinutes * 60_000, logPath, ctx.now, undefined, stallMs, signal));
          let outcome = await importOnce();
          // A failure that is neither a timeout nor a stop by the user is often transient (the brain was still starting or stopping), so it gets one more try.
          if (!outcome.ok && !outcome.counts && outcome.result !== "timeout" && outcome.result !== "cancelled") outcome = await importOnce();
          Object.assign(step, stepView(outcome), { detail: `${target.source}: ${target.folder}${outcome.detail ? ` (${outcome.detail})` : ""}` });
          importedFiles += (outcome.counts?.imported ?? 0) + (outcome.counts?.unchanged ?? 0);
          // The report counts what was read; what was not is the reason to show, unless the import itself broke
          if (target.unreadable && (outcome.ok || (outcome.counts && !outcome.isCapacityRefused))) {
            const reason = unreadableText(target.unreadable);
            // gbrain counts every path it could not read as failed; more than those means a document failed, which is tried again
            const isPartImported = outcome.ok || (outcome.counts?.failed ?? 0) <= target.unreadable.count;
            markUnreadable(ctx, target, reason, { counts: outcome.counts, docCount: target.docCount, partFingerprint: isPartImported ? target.fingerprint : undefined });
            importFailures.push(reason);
            run.issues.push(`${target.folder}: ${reason}`);
            continue;
          }
          if (outcome.ok) markImported(ctx, target, target.fingerprint, target.docCount, outcome.counts);
          else markFailed(ctx, target, outcome.issue ?? outcome.result, outcome.counts, target.docCount);
          if (!outcome.ok && outcome.result !== "cancelled") importFailures.push(outcome.issue ?? outcome.result);
          // Only the engine's own output comes without the step name; the screen tells it apart from the other issue lines by this mark
          if (outcome.issue) run.issues.push(outcome.issue.startsWith("import") ? outcome.issue : `import output: ${outcome.issue}`);
        }
        if (steps.has("import")) await noteLeftOutPages(ctx, this.gbrain, plan, signal, this.log);
        if (steps.has("embed") && !signal?.aborted) {
          const step = pushStep(run, "embed");
          const embedStarted = Date.now();
          let crashed = false;
          const watched = (text: string) => {
            if (GPU_CRASH.test(text)) crashed = true;
          };
          const progress = embedProgress(step, ctx.now);
          const onChunk = (text: string) => (watched(text), progress(text));
          let outcome = await runCliStep(this.gbrain, "embed", EMBED_ARGS, embedTimeoutMinutes * 60_000, logPath, ctx.now, onChunk, stallMs, signal);
          // The embedding model died on the GPU: Ollama goes CPU-only once and the pass is tried again.
          if (!outcome.ok && crashed && this.deps.useCpuOnly && !ctx.config.ollama.cpuOnly && !signal?.aborted) {
            this.log("embedding model crashed (GPU); switching Ollama to CPU-only and trying again");
            await this.deps.useCpuOnly();
            outcome = await runCliStep(this.gbrain, "embed", EMBED_ARGS, embedTimeoutMinutes * 60_000, logPath, ctx.now, onChunk, stallMs, signal);
          }
          // gbrain ends one embed pass with exit 11 after its own 30-minute budget ("re-run picks up"): that is not a failure, the next pass goes on until the total limit.
          while (outcome.result === `exit ${EMBED_BUDGET_EXIT}` && !signal?.aborted && Date.now() - embedStarted < embedTimeoutMinutes * 60_000) {
            outcome = await runCliStep(this.gbrain, "embed", EMBED_ARGS, embedTimeoutMinutes * 60_000 - (Date.now() - embedStarted), logPath, ctx.now, embedProgress(step, ctx.now), stallMs, signal);
          }
          Object.assign(step, stepView(outcome));
          // A step that ended early (time limit) keeps how far it got.
          if (step.detail === null && step.progress) step.detail = progressText(step.progress);
          if (outcome.issue) run.issues.push(outcome.issue);
        }
        return null;
      },
      // A failed folder must not leave the job "done"; the later steps still run.
      failure: () => (importFailures.length ? [...new Set(importFailures)].join("; ") : null),
      partial: () => (importFailures.length && (importFailures.length < plan.changed.length || importedFiles > 0) ? importFailures[0]! : null),
    });
    await result;
  }

  private async summarizeStep(ctx: Ctx, run: MaintenanceRun, sessionIds?: string[]): Promise<void> {
    // Without an AI connected there is nothing to summarize with: the sessions wait, nothing is counted as failed
    if (!ctx.config.summarize.enabled || !llmReady(ctx)) return;
    const step = pushStep(run, "summarize");
    const started = Date.now();
    const track: SummarizeProgress = { provider: ctx.config.ai.provider ?? "none", model: ctx.config.ai.model, phase: "reading", startedAt: ctx.now().toISOString(), total: 0, done: 0, summarized: 0, unchanged: 0, failed: 0, current: null, failures: [], created: [], pruned: 0, stoppedBy: null, givenUp: 0, fallbackUsed: 0 };
    run.summarize = track;
    try {
      const mcp = await (this.deps.mcp ?? defaultMcp(ctx))(ctx.config);
      if (!mcp) {
        step.result = "skipped";
        step.detail = m("runner.notConnected");
        return;
      }
      // The server was started again right after the embed; wait until it answers before the first page is written.
      await this.deps.serverReady?.();
      const summarize = (this.deps.summarizer ?? ((c: Ctx) => withFormatCheck(makeSummarizer(c), c.config.language)))(ctx);
      // Serialized with the other queue jobs, but the server keeps running: the summaries go through MCP.
      const { result } = this.deps.queue.submit({
        kind: "summarize",
        label: "summarize sessions into worklog pages",
        stopServer: false,
        run: () => {
          // The background budget counts from the moment the job runs, not from the wait for the queue.
          const began = Date.now();
          const isBackground = run.trigger === "background";
          return runWorklog(ctx, { mcp, summarize, log: this.log, progress: (text) => (step.detail = text), track, handled: (done, total) => (step.progress = { done, total }), shouldStop: () => run.cancelled === true || (isBackground && Date.now() - began > BACKGROUND_SUMMARY_BUDGET_MS), retryGivenUp: run.trigger === "manual", onlyIds: sessionIds && new Set(sessionIds), newestFirst: isBackground });
        },
        describe: (value) => value.text,
        partial: (value) => value.failures[0] ?? null,
      });
      const outcome = await result;
      step.result = outcome.failures.length ? `${m("runner.02", { length: outcome.failures.length })}` : "ok";
      step.detail = outcome.text;
      for (const failure of outcome.failures) addSummaryIssue(run, failure);
    } catch (e) {
      // A failed summary run is reported; the next run retries every session whose hash is not stored.
      step.result = "failed";
      step.detail = errorMessage(e);
      addSummaryIssue(run, errorMessage(e));
    } finally {
      step.seconds = seconds(started);
    }
  }
}

function addSummaryIssue(run: MaintenanceRun, text: string): void {
  const issue = `${WORKLOG_FAILURE_PREFIX()}${text}`;
  run.issues.push(issue);
  (run.summaryIssues ??= []).push(issue);
}

function defaultMcp(ctx: Ctx): (config: AppConfig) => Promise<McpClient | null> {
  return (config) => localMcp(ctx, config);
}

/** "import=ok x47, embed=ok": equal consecutive steps (one import per folder) are counted instead of repeated. */
export function stepsText(steps: MaintenanceStep[]): string {
  const parts: string[] = [];
  let last = "";
  let count = 0;
  const flush = () => {
    if (count) parts.push(count > 1 ? `${last} x${count}` : last);
  };
  for (const step of steps) {
    const text = `${step.name}=${step.result}`;
    if (text === last) count++;
    else {
      flush();
      last = text;
      count = 1;
    }
  }
  flush();
  return parts.join(", ");
}

function pushStep(run: MaintenanceRun, name: MaintenanceStepName): MaintenanceStep {
  const step: MaintenanceStep = { name, result: "running", seconds: 0, detail: null };
  run.steps.push(step);
  return step;
}

function stepView(outcome: MaintenanceStep): Pick<MaintenanceStep, "result" | "seconds" | "detail"> {
  return { result: outcome.result, seconds: outcome.seconds, detail: outcome.detail };
}

function seconds(startedMs: number): number {
  return Math.round((Date.now() - startedMs) / 1000);
}
