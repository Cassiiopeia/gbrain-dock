// Maintenance queue: gbrain CLI work that needs the brain to itself (PGLite admits one process).
// Jobs run one at a time in FIFO order: stop the server, run the job, start the server again.

import { randomBytes } from "node:crypto";
import type { QueueJob, QueueSnapshot } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { JobLog, type JobResult, type JobSummary } from "./job-log.ts";

export interface QueueServer {
  stop(opts?: { maintenance?: boolean }): Promise<void>;
  start(): Promise<void>;
  waitHealthy(timeoutMs: number): Promise<void>;
}

export interface JobSpec<T> {
  kind: QueueJob["kind"];
  label: string;
  /** Default true: the server is stopped for the job and started again afterwards. */
  stopServer?: boolean;
  run: () => Promise<T>;
  /** One-line, secret-free summary of a result for the job's detail. */
  describe?: (value: T) => string | null;
  /** Why a job that ran to its end still counts as failed, or null. */
  failure?: (value: T) => string | null;
  /** Why a job that did only part of its work counts as partial, or null. */
  partial?: (value: T) => string | null;
}

interface Entry {
  job: QueueJob;
  spec: JobSpec<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

export interface QueueOptions {
  now?: () => Date;
  historySize?: number;
  /** How long to wait for the server to answer /health after a job. */
  restartTimeoutMs?: number;
  onEvent?: (message: string) => void;
  /** Why a job of this kind must not run now; it fails with that reason and the server is left alone. */
  holdReason?: (kind: QueueJob["kind"]) => string | null;
  /** After work that had the brain to itself, before the server starts: setup may have made the brain of the user's own gbrain. */
  afterBrainWork?: () => void;
}

export class MaintenanceQueue {
  private pending: Entry[] = [];
  private current: Entry | null = null;
  private history: QueueJob[] = [];
  private draining: Promise<void> | null = null;
  private readonly now: () => Date;
  private readonly historySize: number;
  private readonly restartTimeoutMs: number;
  private readonly onEvent: (message: string) => void;

  private readonly jobLog: JobLog;
  private readonly holdReason: NonNullable<QueueOptions["holdReason"]>;
  private readonly afterBrainWork: () => void;

  constructor(private readonly server: QueueServer | null, opts: QueueOptions = {}) {
    this.now = opts.now ?? (() => new Date());
    this.historySize = opts.historySize ?? 20;
    this.restartTimeoutMs = opts.restartTimeoutMs ?? 120_000;
    this.onEvent = opts.onEvent ?? (() => {});
    this.jobLog = new JobLog(this.onEvent);
    this.holdReason = opts.holdReason ?? (() => null);
    this.afterBrainWork = opts.afterBrainWork ?? (() => {});
  }

  /** Queue a job; `result` settles with the job's own return value (or its error). */
  submit<T>(spec: JobSpec<T>): { job: QueueJob; result: Promise<T> } {
    const job: QueueJob = {
      id: `${this.now().getTime().toString(36)}-${randomBytes(3).toString("hex")}`,
      kind: spec.kind,
      label: spec.label,
      state: "queued",
      createdAt: this.now().toISOString(),
      finishedAt: null,
      detail: null,
    };
    let resolve!: (value: unknown) => void;
    let reject!: (error: unknown) => void;
    const jobOutcome = new Promise<T>((settle, fail) => {
      resolve = settle as (value: unknown) => void;
      reject = fail;
    });
    // Callers that only queue a job never await `result`; its failure is kept in the job's detail.
    jobOutcome.catch(() => {});
    this.pending.push({ job, spec: spec as JobSpec<unknown>, resolve, reject });
    this.onEvent(`queued job ${job.id} (${job.kind}: ${job.label})`);
    this.kick();
    return { job: { ...job }, result: jobOutcome };
  }

  /** The restart job: stop and start the server with nothing in between. */
  restart(label = "restart gbrain server"): { job: QueueJob; result: Promise<null> } {
    return this.submit({ kind: "restart", label, run: async () => null });
  }

  snapshot(): QueueSnapshot {
    return {
      running: this.current ? { ...this.current.job } : null,
      queued: this.pending.map((entry) => ({ ...entry.job })),
      recent: this.history.map((job) => ({ ...job })),
    };
  }

  get(id: string): QueueJob | null {
    if (this.current?.job.id === id) return { ...this.current.job };
    const queued = this.pending.find((entry) => entry.job.id === id);
    if (queued) return { ...queued.job };
    const finished = this.history.find((job) => job.id === id);
    return finished ? { ...finished } : null;
  }

  /** The last few finished jobs of every kind, for the log export. */
  latestFailedJob(): JobSummary | null {
    return this.jobLog.latestFailed();
  }

  lastJobs(): JobSummary[] {
    return this.jobLog.lastJobs();
  }

  /** Resolves when no job is running or queued. */
  async idle(): Promise<void> {
    while (this.draining) await this.draining;
  }

  private kick(): void {
    if (this.draining) return;
    this.draining = (async () => {
      while (this.pending.length) {
        const entry = this.pending.shift()!;
        await this.runEntry(entry);
      }
    })().finally(() => {
      this.draining = null;
      if (this.pending.length) this.kick();
    });
  }

  private async runEntry(entry: Entry): Promise<void> {
    const { job, spec } = entry;
    this.current = entry;
    job.state = "running";
    this.jobLog.started(job);
    const startedAtMs = Date.now();
    const held = this.holdReason(job.kind);
    const shouldStopServer = !held && spec.stopServer !== false && this.server !== null;
    const notes: string[] = [];
    const stoppedAtMs = Date.now();
    let isFailed = false;
    let partialCause: string | null = null;
    let failureCause: string | null = null;
    let counts: string | null = null;
    let jobResult: unknown = undefined;
    let error: unknown = null;
    try {
      if (held) throw new Error(held);
      if (shouldStopServer) await this.server!.stop({ maintenance: true });
      jobResult = await spec.run();
      const summary = spec.describe ? spec.describe(jobResult) : null;
      if (summary) notes.push(summary);
      counts = summary;
      partialCause = spec.partial?.(jobResult) ?? null;
      const failure = spec.failure?.(jobResult) ?? null;
      if (failure) {
        isFailed = true;
        failureCause = failure;
        notes.push(failure);
      }
    } catch (e) {
      // Recorded in the job and passed on to the submitter through entry.reject below.
      isFailed = true;
      error = e;
      failureCause = errorMessage(e);
      notes.push(failureCause);
    } finally {
      if (shouldStopServer) {
        try {
          this.afterBrainWork();
          await this.server!.start();
          await this.server!.waitHealthy(this.restartTimeoutMs);
        } catch (e) {
          // A server that does not come back marks the job failed; it retries by itself unless its start was given up.
          isFailed = true;
          failureCause ??= `server restart: ${errorMessage(e)}`;
          notes.push(`server restart: ${errorMessage(e)}`);
        }
        // Stop > job > start > healthy (or the wait gave up): what a person using gbrain meanwhile felt
        job.serverDownMs = Date.now() - stoppedAtMs;
      }
    }
    job.state = isFailed ? "failed" : "done";
    job.finishedAt = this.now().toISOString();
    job.detail = notes.length ? notes.join("; ") : null;
    this.current = null;
    this.history.unshift({ ...job });
    this.history.length = Math.min(this.history.length, this.historySize);
    const result: JobResult = partialCause !== null ? "partial" : isFailed ? "failed" : "success";
    this.jobLog.finished(job, result, counts, partialCause ?? failureCause, startedAtMs);
    if (error !== null) entry.reject(error);
    else entry.resolve(jobResult);
  }
}
