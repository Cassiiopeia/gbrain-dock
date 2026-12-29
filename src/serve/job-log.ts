// The three lines every background job leaves in the log (started, finished, cause) and the last jobs per kind for the export.

import type { QueueJob } from "../core/contract.ts";
import { explainFailure, keptTakenReason } from "../core/failure-reason.ts";

export type JobResult = "success" | "partial" | "failed" | "stopped" | "held";

export interface JobSummary {
  id: string;
  kind: QueueJob["kind"];
  label: string;
  result: JobResult;
  finishedAt: string;
  seconds: number;
  cause: string | null;
}

const KEPT_PER_KIND = 5;
/** Longest tail of the raw error kept on a cause line. */
const CAUSE_DETAIL_CHARS = 200;

export function causeLine(raw: string): string {
  const kept = keptTakenReason(raw);
  if (kept) return `${kept.code} ${kept.sentence}`;
  const { code, text } = explainFailure(raw);
  // gbrain ends this one by naming a process to stop, which the screens do not repeat
  if (code.startsWith("brain_")) return `${code} ${text}`;
  const lastLine = raw.trim().split("\n").at(-1) ?? "";
  return `${code} ${text} | ${lastLine.slice(0, CAUSE_DETAIL_CHARS)}`;
}

export class JobLog {
  private readonly recent = new Map<QueueJob["kind"], JobSummary[]>();
  private readonly repeats = new Map<string, number>();

  constructor(private readonly write: (line: string) => void) {}

  started(job: QueueJob): void {
    this.write(`${job.kind} ${job.id} started (${job.label})`);
  }

  finished(job: QueueJob, result: JobResult, counts: string | null, rawCause: string | null, startedAtMs: number): void {
    const seconds = Math.round((Date.now() - startedAtMs) / 1000);
    const cause = rawCause === null ? null : causeLine(rawCause);
    this.write(`${job.kind} ${job.id} finished: ${result}${counts ? `, ${counts}` : ""}, ${seconds}s`);
    if (cause !== null) this.writeCause(job, cause);
    else this.forgetRepeats(job.kind);
    const list = [{ id: job.id, kind: job.kind, label: job.label, result, finishedAt: job.finishedAt!, seconds, cause }, ...(this.recent.get(job.kind) ?? [])];
    this.recent.set(job.kind, list.slice(0, KEPT_PER_KIND));
  }

  lastJobs(): JobSummary[] {
    return [...this.recent.values()].flat();
  }

  /** The newest job that left a cause line (failed or partial), for the run history on the log screen. */
  latestFailed(): JobSummary | null {
    return this.lastJobs().filter((job) => job.cause !== null).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))[0] ?? null;
  }

  /** The same cause again is written in full once, then only at the 2nd, 4th, 8th ... time. */
  private writeCause(job: QueueJob, cause: string): void {
    const key = `${job.kind}\n${cause}`;
    const count = (this.repeats.get(key) ?? 0) + 1;
    this.repeats.set(key, count);
    if (count === 1) this.write(`${job.kind} ${job.id} cause: ${cause}`);
    else if ((count & (count - 1)) === 0) this.write(`${job.kind} ${job.id} same cause, ${count} times: ${cause.split(" ")[0]}`);
  }

  private forgetRepeats(kind: QueueJob["kind"]): void {
    for (const key of this.repeats.keys()) if (key.startsWith(`${kind}\n`)) this.repeats.delete(key);
  }
}
