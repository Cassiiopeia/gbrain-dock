// The checkpoint of an import of past conversations: what the user chose, how far it got and which sessions are done.
// It is written while the import runs, so a stop, a restart or an update continues where it stood.

import { join } from "node:path";
import type { BackfillCounts, BackfillFailure, BackfillProgress, BackfillRange } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { backfillSource, type SessionRef } from "./backfill-sources/index.ts";
import type { SessionInfo } from "./backfill-page.ts";

export interface BackfillCheckpoint {
  version: 1;
  progress: BackfillProgress;
  /** Ids of the sessions this import has gone through. */
  doneIds: string[];
  /** Change stamps of session files, by session id. Kept across imports. */
  stamps: SessionStamps;
}

export interface SessionStamps {
  /** Sessions found without conversation. */
  empty: Record<string, string>;
  /** Sessions of an import-only tool as last brought in: a changed file has something new for the next import. */
  imported: Record<string, string>;
}

/** True for a session of an import-only tool whose file is not the one last brought in; automatic saving covers the others. */
export function hasGrownSinceImport(ref: SessionRef, imported: Record<string, string>): boolean {
  return Boolean(backfillSource(ref.tool).isImportOnly) && imported[ref.sessionId] !== ref.changeStamp;
}

/** Remembers how a finished session's file looked. */
function recordStamp(stamps: SessionStamps, ref: SessionRef, kind: "imported" | "existing" | "empty" | "failed"): void {
  if (kind === "empty") stamps.empty[ref.sessionId] = ref.changeStamp;
  else delete stamps.empty[ref.sessionId];
  if (kind !== "failed" && backfillSource(ref.tool).isImportOnly) stamps.imported[ref.sessionId] = ref.changeStamp;
}

const stringValues = (value: unknown) => Object.fromEntries(Object.entries((value as Record<string, unknown> | undefined) ?? {}).filter(([, stamp]) => typeof stamp === "string")) as Record<string, string>;

export const MAX_FAILURES = 200;

export function emptyCounts(total = 0): BackfillCounts {
  return { total, done: 0, imported: 0, existing: 0, empty: 0, failed: 0 };
}

export function idleProgress(): BackfillProgress {
  return { ...emptyCounts(), state: "idle", startedAt: null, finishedAt: null, range: { from: null, to: null }, profileIds: [], perProfile: {}, current: null, failures: [], retry: null, etaAt: null, message: null };
}

export function newProgress(profileIds: string[], range: BackfillRange, startedAt: string, isOffTimeSkipped = false): BackfillProgress {
  return { ...idleProgress(), state: "running", startedAt, profileIds, range, isOffTimeSkipped };
}

/** True when the saved numbers cannot come from a real run (more done than total, or the categories do not add up to done). */
export function hasImpossibleNumbers(progress: BackfillProgress): boolean {
  const rows = [progress, ...Object.values(progress.perProfile ?? {})];
  return rows.some((row) => row.done > row.total || row.imported + row.existing + row.empty + row.failed !== row.done);
}

const statePath = (ctx: Ctx) => join(ctx.stateDir, "backfill-state.json");

/** The saved checkpoint; null when there is none or the file cannot be read (an unreadable file is never overwritten before a new start). */
export function readCheckpoint(ctx: Ctx): BackfillCheckpoint | null {
  const read = readJsonObject(statePath(ctx));
  if (read.state !== "ok" || read.value.version !== 1) return null;
  const progress = read.value.progress as BackfillProgress | undefined;
  if (!progress || typeof progress.state !== "string" || !Array.isArray(read.value.doneIds)) return null;
  const stamps = { empty: stringValues(read.value.emptyStamps), imported: stringValues(read.value.importedStamps) };
  return { version: 1, progress: { ...idleProgress(), ...progress }, doneIds: (read.value.doneIds as unknown[]).filter((id): id is string => typeof id === "string"), stamps };
}

export function writeCheckpoint(ctx: Ctx, progress: BackfillProgress, doneIds: Iterable<string>, stamps: SessionStamps): void {
  writeJsonAtomic(statePath(ctx), { version: 1, progress, doneIds: [...doneIds], emptyStamps: stamps.empty, importedStamps: stamps.imported }, { indent: 0 });
}

export function recordFailure(progress: BackfillProgress, ref: SessionRef, reason: string, log: (line: string) => void): void {
  progress.failures.push({ title: ref.path, reason, sessionId: ref.sessionId, profileId: ref.profileId });
  progress.failures.splice(0, Math.max(0, progress.failures.length - MAX_FAILURES));
  log(`backfill: ${ref.path}: ${reason}`);
}

function removeFailure(progress: BackfillProgress, failure: BackfillFailure): void {
  progress.failures = progress.failures.filter((candidate) => candidate !== failure);
}

/** A failed session that turned out fine: it moves from "failed" to what it is (the number gone through stays). */
export function resolveFailure(progress: BackfillProgress, stamps: SessionStamps, ref: SessionRef, failure: BackfillFailure, kind: "imported" | "existing" | "empty"): void {
  removeFailure(progress, failure);
  const row = (progress.perProfile[ref.profileId] ??= emptyCounts());
  for (const counts of [progress, row]) {
    counts.failed = Math.max(0, counts.failed - 1);
    counts[kind]++;
  }
  recordStamp(stamps, ref, kind);
}

/** A failed session whose file is missing is removed from the counts of the import. */
export function dropFailure(progress: BackfillProgress, failure: BackfillFailure): void {
  removeFailure(progress, failure);
  const row = failure.profileId ? progress.perProfile[failure.profileId] : undefined;
  for (const counts of [progress, row]) {
    if (!counts) continue;
    counts.failed = Math.max(0, counts.failed - 1);
    counts.done = Math.max(0, counts.done - 1);
    counts.total = Math.max(0, counts.total - 1);
  }
}

/** Counts one finished session in the totals and its profile's row, remembers it, and updates the estimated finish. */
export function countOutcome(progress: BackfillProgress, doneIds: Set<string>, stamps: SessionStamps, runMark: { at: number; done: number }, ref: SessionRef, kind: "imported" | "existing" | "empty" | "failed", log: (line: string) => void): void {
  const row = (progress.perProfile[ref.profileId] ??= emptyCounts());
  for (const counts of [progress, row]) {
    counts[kind]++;
    counts.done++;
    // Never more done than total: a second loop on one progress would show up here.
    if (counts.done > counts.total) {
      log(`backfill: counter above total (${counts.done}/${counts.total}), clamped`);
      counts.done = counts.total;
    }
  }
  doneIds.add(ref.sessionId);
  recordStamp(stamps, ref, kind);
  const sinceRun = Date.now() - runMark.at;
  const doneInRun = progress.done - runMark.done;
  progress.etaAt = doneInRun >= 10 && sinceRun > 30_000 ? new Date(Date.now() + (sinceRun / doneInRun) * (progress.total - progress.done)).toISOString() : null;
}

/** Sessions whose skipped lines an import already added (a session is read again after a temporary failure). */
const countedSkips = new WeakMap<BackfillProgress, Set<string>>();

/** Adds the lines a session file left out as unknown format to the import's count, once per session; returns the session. */
export function countSkippedLines(progress: BackfillProgress, ref: SessionRef, session: SessionInfo, log: (line: string) => void): SessionInfo {
  const counted = countedSkips.get(progress) ?? new Set<string>();
  countedSkips.set(progress, counted);
  if (session.skippedLines && !counted.has(ref.sessionId)) {
    counted.add(ref.sessionId);
    progress.skippedLines = (progress.skippedLines ?? 0) + session.skippedLines;
    log(`backfill: ${ref.path}: ${session.skippedLines} line(s) in an unknown format skipped`);
  }
  return session;
}
