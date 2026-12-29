// Document import pieces of maintenance: which folders go to which source, which changed, and running one gbrain CLI step.

import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import type { AppConfig } from "../core/config.ts";
import { expandDocsPath, pathKey } from "../core/docs-folders.ts";
import type { Ctx } from "../core/context.ts";
import { redactText } from "../core/redact.ts";
import type { ImportCounts, MaintenanceStep } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { explainFailure, takenReason } from "../core/failure-reason.ts";
import { appendRotating, rotateLogFile } from "../core/log-rotate.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import type { LeftOutPages } from "../core/contract-left-out.ts";
import { findLeftOutPages } from "./left-out-pages.ts";
import { EMPTIED_CODE, scanFolder, unreadableText, type FolderScan, type UnreadablePart } from "./folder-read.ts";

export interface IngestTarget {
  source: string;
  folder: string;
  /** The config.json docsFolders path this folder comes from (a "*" pattern for an expanded folder). */
  entry: string;
  extensions: string[];
  exclude: string[];
}

export interface IngestStateEntry {
  source: string;
  folder: string;
  /** Fingerprint at the last successful import. */
  fingerprint: string;
  importedAt: string;
  /** Documents counted at the last successful import or unchanged check. */
  docCount?: number;
  counts?: ImportCounts;
  /** Last run that found the folder unchanged. */
  checkedAt?: string;
  /** Last failed attempt (import failed, folder missing); cleared by the next success. */
  error?: string;
  errorAt?: string;
  /** The last failure was a folder that could not be read, whole or in part; it is over as soon as a scan reads it all. */
  isUnreadable?: boolean;
  /** Fingerprint of what could be read when only part of the folder was imported; while it stays the same there is nothing new to import. */
  partFingerprint?: string;
  /** Pages in the brain from the subfolders the entry leaves out, as the last run found them. */
  leftOutPages?: LeftOutPages;
}

export const EMBED_ARGS = ["embed", "--stale"];

/** Issue line of an embed step that a rerun cannot fix (the screens match this text, run-advice.js). */
export const EMBED_BLOCKED_PREFIX = "embed-blocked: ";
/** Issue line of an import that ran out of time: the screens know it by this mark, whatever language the rest is in. */
export const IMPORT_TIMEOUT_PREFIX = "import-timeout: ";

const isWindows = process.platform === "win32";

function folderKey(folder: string): string {
  const full = resolve(folder);
  return isWindows ? full.toLowerCase() : full;
}

export function targetKey(target: Pick<IngestTarget, "source" | "folder">): string {
  return `${target.source}|${folderKey(target.folder)}`;
}

export interface TargetFilter {
  source?: string;
  /** A docsFolders path, or one folder a "*" pattern expanded to. */
  folder?: string;
}

/** Every folder of config.docsFolders ("*" patterns expanded), in config order; duplicates dropped. */
export function ingestTargets(config: AppConfig, filter: TargetFilter = {}): IngestTarget[] {
  const seen = new Set<string>();
  const out: IngestTarget[] = [];
  const wanted = filter.folder === undefined ? null : pathKey(filter.folder);
  for (const entry of config.docsFolders) {
    if (filter.source !== undefined && entry.source !== filter.source) continue;
    const isEntryWanted = wanted === null || pathKey(entry.path) === wanted;
    for (const folder of expandDocsPath(entry.path)) {
      if (!isEntryWanted && pathKey(folder) !== wanted) continue;
      const target: IngestTarget = { source: entry.source, folder, entry: entry.path, extensions: entry.extensions, exclude: entry.exclude ?? [] };
      const key = targetKey(target);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(target);
    }
  }
  return out;
}

/** scanFolder's fingerprint alone, over every file. */
export function folderFingerprint(folder: string): string | null {
  return scanFolder(folder)?.fingerprint ?? null;
}

export function ingestStatePath(ctx: Ctx): string {
  return join(ctx.stateDir, "ingest-state.json");
}

export function readIngestState(ctx: Ctx): Record<string, IngestStateEntry> {
  const read = readJsonObject(ingestStatePath(ctx));
  if (read.state !== "ok") return {};
  const targets = read.value.targets;
  return targets && typeof targets === "object" ? (targets as Record<string, IngestStateEntry>) : {};
}

function updateState(ctx: Ctx, change: (targets: Record<string, IngestStateEntry>) => void): void {
  const targets = readIngestState(ctx);
  change(targets);
  writeJsonAtomic(ingestStatePath(ctx), { version: 1, targets });
}

export type ChangedTarget = IngestTarget & FolderScan;
export type UnchangedTarget = IngestTarget & { docCount: number };
export type UnreadableTarget = IngestTarget & { unreadable: UnreadablePart; partFingerprint?: string };

export interface TargetPlan {
  changed: ChangedTarget[];
  unchanged: UnchangedTarget[];
  missing: IngestTarget[];
  /** Nothing to import: the folder cannot be read, what can be read of it is imported already, or it is held back for its left-out part. */
  unreadable: UnreadableTarget[];
}

/** Split targets by whether their documents changed since the last successful import. */
export function changedTargets(ctx: Ctx, targets: IngestTarget[]): TargetPlan {
  const state = readIngestState(ctx);
  const changed: ChangedTarget[] = [];
  const unchanged: UnchangedTarget[] = [];
  const missing: IngestTarget[] = [];
  const unreadable: UnreadableTarget[] = [];
  for (const target of targets) {
    const scan = scanFolder(target.folder, { extensions: target.extensions, exclude: target.exclude });
    const last = state[targetKey(target)];
    if (scan === null) missing.push(target);
    else if (scan.leftOut) unreadable.push({ ...target, unreadable: scan.leftOut });
    // Not counted as zero documents: what was imported stays, and so does the last count
    else if (scan.isEmpty && last?.docCount) unreadable.push({ ...target, unreadable: { code: EMPTIED_CODE, path: "", count: 1 } });
    // The folder itself: nothing was read, so what is known about its readable part stays
    else if (scan.unreadable?.path === "") unreadable.push({ ...target, unreadable: scan.unreadable, partFingerprint: last?.partFingerprint });
    else if (scan.unreadable && last?.partFingerprint === scan.fingerprint) unreadable.push({ ...target, unreadable: scan.unreadable, partFingerprint: scan.fingerprint });
    // Partly read: the last full count stays
    else if (scan.unreadable) changed.push({ ...target, ...scan, docCount: last?.docCount ?? scan.docCount });
    else if (last?.fingerprint === scan.fingerprint) unchanged.push({ ...target, docCount: scan.docCount });
    else changed.push({ ...target, ...scan });
  }
  return { changed, unchanged, missing, unreadable };
}

/** Record a successful import of the target with the scan taken before it ran. */
export function markImported(ctx: Ctx, target: Pick<IngestTarget, "source" | "folder">, fingerprint: string, docCount?: number, counts?: ImportCounts): void {
  updateState(ctx, (targets) => {
    const entry: IngestStateEntry = { source: target.source, folder: target.folder, fingerprint, importedAt: ctx.now().toISOString() };
    if (counts) entry.counts = counts;
    if (docCount !== undefined) entry.docCount = docCount;
    targets[targetKey(target)] = entry;
  });
}

/** Record that a run found these folders unchanged (their documents are all imported). */
export function markUnchanged(ctx: Ctx, list: UnchangedTarget[]): void {
  if (!list.length) return;
  const at = ctx.now().toISOString();
  updateState(ctx, (targets) => {
    for (const target of list) {
      const entry = targets[targetKey(target)];
      if (!entry) continue;
      entry.docCount = target.docCount;
      entry.checkedAt = at;
      entry.counts = { imported: 0, unchanged: target.docCount, failed: 0, skipped: 0 };
      delete entry.error;
      delete entry.errorAt;
      delete entry.isUnreadable;
      delete entry.partFingerprint;
    }
  });
}

export const hasLeftOut = (plan: TargetPlan): boolean => [...plan.changed, ...plan.unchanged, ...plan.unreadable].some((target) => target.exclude.length);

/** Looked at again right before gbrain reads the folder: a document may have arrived in a left-out part since the plan. */
export function holdBack(ctx: Ctx, issues: string[], step: { result: string; detail: string | null }, target: IngestTarget): boolean {
  const held = scanFolder(target.folder, { extensions: target.extensions, exclude: target.exclude })?.leftOut;
  if (!held) return false;
  const reason = unreadableText(held);
  markUnreadable(ctx, target, reason, {});
  Object.assign(step, { result: "failed", detail: `${target.source}: ${target.folder}` });
  issues.push(`${target.folder}: ${reason}`);
  return true;
}

/** Keeps the list of pages that came in from left-out subfolders earlier. A list that could not be read leaves the last one as it was. */
export async function noteLeftOutPages(ctx: Ctx, gbrain: GbrainRunner, plan: TargetPlan, signal: AbortSignal | undefined, log: (line: string) => void): Promise<void> {
  for (const target of [...plan.changed, ...plan.unchanged, ...plan.unreadable]) {
    if (!target.exclude.length || signal?.aborted) continue;
    try {
      const pages = await findLeftOutPages(gbrain, target.source, importRoot(target.folder), target.exclude);
      updateState(ctx, (targets) => {
        const key = targetKey(target);
        targets[key] = { ...(targets[key] ?? { source: target.source, folder: target.folder, fingerprint: "", importedAt: "" }), leftOutPages: pages };
      });
    } catch (e) {
      // Only the list is missing: the import and the other folders go on
      log(`left-out pages of ${target.folder}: ${errorMessage(e)}`);
    }
  }
}

/** Record a failed attempt; the last successful import (fingerprint, time) stays. */
export function markFailed(ctx: Ctx, target: Pick<IngestTarget, "source" | "folder">, error: string, counts?: ImportCounts, docCount?: number): void {
  recordFailure(ctx, target, error, { counts, docCount });
}

/** Record a folder that could not be read, whole or in part; partFingerprint only when everything readable is imported. */
export function markUnreadable(ctx: Ctx, target: Pick<IngestTarget, "source" | "folder">, error: string, part: { counts?: ImportCounts; docCount?: number; partFingerprint?: string }): void {
  recordFailure(ctx, target, error, { ...part, isUnreadable: true });
}

function recordFailure(ctx: Ctx, target: Pick<IngestTarget, "source" | "folder">, error: string, { counts, docCount, isUnreadable, partFingerprint }: Pick<IngestStateEntry, "counts" | "docCount" | "isUnreadable" | "partFingerprint">): void {
  updateState(ctx, (targets) => {
    const key = targetKey(target);
    const entry = targets[key] ?? { source: target.source, folder: target.folder, fingerprint: "", importedAt: "" };
    if (docCount !== undefined) entry.docCount = docCount;
    entry.counts = counts;
    entry.error = error;
    entry.errorAt = ctx.now().toISOString();
    if (isUnreadable) entry.isUnreadable = true;
    else delete entry.isUnreadable;
    if (partFingerprint) entry.partFingerprint = partFingerprint;
    else delete entry.partFingerprint;
    targets[key] = entry;
  });
}

/** gbrain refuses a symlinked root, so it gets the resolved folder; config and ingest state keep the configured path. */
export function importRoot(folder: string): string {
  // gbrain stores each file as a file URL, which drops the name "localhost" and then cannot be read back, so every
  // later import of those pages fails. The same share under 127.0.0.1 keeps its host
  return resolvedRoot(folder).replace(/^\\\\localhost\\/i, "\\\\127.0.0.1\\");
}

function resolvedRoot(folder: string): string {
  try {
    const real = realpathSync.native(folder);
    // Same path but for letter case or slashes: not a link, passed as configured.
    return pathKey(real) === pathKey(resolve(folder)) ? folder : real;
  } catch {
    return folder;
  }
}

// gbrain admits imports 32 files per worker and refuses a writer past 100 outstanding requests
const IMPORT_MAX_WORKERS = 2;
const WRITE_CAPACITY_REFUSAL = /Write capacity exhausted/i;

export function importArgs(config: AppConfig, target: Pick<IngestTarget, "source" | "folder">, workers = config.ingest.workers): string[] {
  // The later embed step handles vectors so import works without a model.
  const args = ["import", importRoot(target.folder), "--source", target.source, "--no-embed", "--json"];
  if (config.ingest.allowNoncanonicalRoot) args.push("--allow-noncanonical-root");
  args.push("--workers", String(Math.min(workers, IMPORT_MAX_WORKERS)));
  return args;
}

/**
 * Import of one folder: run > (refused writes) run again with one worker while files keep getting in.
 * gbrain keeps a checkpoint, so each pass only sends what is still missing.
 */
export async function runImportStep(
  config: AppConfig,
  target: Pick<IngestTarget, "source" | "folder">,
  run: (args: string[]) => ReturnType<typeof runCliStep>,
): ReturnType<typeof runCliStep> {
  let outcome = await run(importArgs(config, target));
  let imported = outcome.counts?.imported ?? 0;
  // Files this pass alone got in; a pass that gets none in ends the loop
  let added = imported;
  while (outcome.isCapacityRefused && added > 0) {
    const next = await run(importArgs(config, target, 1));
    added = next.counts?.imported ?? 0;
    imported += added;
    if (next.counts) {
      // Files of earlier passes come back as unchanged; count them once, as imported
      next.counts = { ...next.counts, imported, unchanged: Math.max(0, next.counts.unchanged - (imported - added)) };
    }
    outcome = next;
  }
  return outcome;
}

export function maintenanceLogPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "logs", "maintenance.log");
}

/** Move the log to <path>.1 (older ones shift, 5 are kept) when it is larger than bytes. Returns the error text, or null. */
export function rotateLog(path: string, bytes: number): string | null {
  try {
    rotateLogFile(path, { maxBytes: bytes });
    return null;
  } catch (error) {
    // Rotation is best effort: the caller logs the reason and keeps appending.
    return errorMessage(error);
  }
}

/** The log is a diagnostic aid; a locked or full disk must not fail the step itself (appendRotating never throws). */
function appendLog(path: string, text: string): void {
  appendRotating(path, text);
}

/** yyyy-MM-dd HH:mm:ss in local time. */
function logTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function minutesText(ms: number): string {
  const minutes = ms / 60_000;
  return Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);
}

/** "First error: …" of gbrain embed, else its last output line ("[models]" warnings mention API keys, so the whole output is not matched). */
function embedErrorLine(stderr: string, stdout: string): string {
  const output = `${stdout}\n${stderr}`;
  return redactText(/First error: (.+)/.exec(output)?.[1] ?? output.trim().split(/\r?\n/).at(-1) ?? "");
}

/** Run one gbrain CLI step, appending a header and its output to the log. Timeout and nonzero exit become issues. */
export async function runCliStep(
  gbrain: GbrainRunner,
  name: string,
  args: string[],
  timeoutMs: number,
  logPath: string,
  now: () => Date,
  onChunk?: (text: string) => void,
  idleMs?: number,
  signal?: AbortSignal,
): Promise<MaintenanceStep & { ok: boolean; issue: string | null; counts?: ImportCounts; isCapacityRefused?: boolean }> {
  const started = now();
  appendLog(logPath, `\n=== ${logTime(started)} gbrain ${args.join(" ")}\n`);
  const seconds = () => Math.max(0, Math.floor((now().getTime() - started.getTime()) / 1000));
  let run;
  try {
    run = await gbrain.run(args, { timeoutMs, onChunk, idleTimeoutMs: idleMs, signal });
  } catch (error) {
    // Spawn failure (bun missing, access denied): the step fails, the run goes on to restart the server.
    const message = errorMessage(error);
    appendLog(logPath, `${message}\n`);
    return { name, result: "failed", seconds: seconds(), detail: message, ok: false, issue: `${name}${m("ingest.01")}${message}` };
  }
  appendLog(logPath, run.stdout);
  appendLog(logPath, run.stderr);
  // Stopped by the user: not a failure, nothing to report as an issue.
  if (run.cancelled) return { name, result: "cancelled", seconds: seconds(), detail: m("ingest.cancelled"), ok: false, issue: null };
  if (run.timedOut) {
    const reason = run.stalled ? m("ingest.stalled", { minutes: minutesText(idleMs ?? timeoutMs) }) : m("ingest.02", { timeoutMs: minutesText(timeoutMs) });
    return { name, result: "timeout", seconds: seconds(), detail: null, ok: false, issue: `${name === "import" ? IMPORT_TIMEOUT_PREFIX : ""}${name}${reason}` };
  }
  // The engine includes unchanged and malformed inputs in skipped. Report disjoint counts.
  const report = name === "import" ? run.json as Record<string, unknown> | null : null;
  const counts = report && typeof report.imported === "number" ? {
    imported: report.imported, unchanged: Number(report.unchanged ?? 0),
    skipped: Number(report.malformed_skipped ?? 0), failed: Number(report.errors ?? 0),
  } : undefined;
  if (name === "import" && (run.exitCode !== 0 || counts?.failed)) {
    // gbrain's model warnings name an "API key" and would be read as the cause of the failed files
    const output = (run.stderr.trim() || run.stdout.trim()).split(/\r?\n/).filter((line) => !line.startsWith("[models]")).join("\n");
    const detail = redactText(output).slice(-1200);
    // A refused write needs a next step the person can take, not the engine's wording
    const isCapacityRefused = WRITE_CAPACITY_REFUSAL.test(`${run.stdout}${run.stderr}`);
    // Who has the brain is said in words: gbrain's text names a process to end
    // Only when nothing was imported at all: with counts, the other files' own reasons are what matters
    const taken = counts ? null : takenReason(output);
    const issue = isCapacityRefused ? m("ingest.capacity", { failed: counts?.failed ?? 0 }) : taken ? taken.sentence : detail || "import: " + run.exitCode;
    return { name, result: "failed", seconds: seconds(), detail: null, ok: false, counts, issue, isCapacityRefused };
  }
  if (run.exitCode !== 0) {
    // Embed failure reason: shown in words, raw output stays in the log
    const reason = name === "embed" ? explainFailure(embedErrorLine(run.stderr, run.stdout)) : null;
    // A brain that is taken is not something a setting changes: the step stays one that resumes
    const isReasonKnown = reason !== null && reason.code !== "unknown" && !reason.code.startsWith("brain_");
    const issue = isReasonKnown ? `${EMBED_BLOCKED_PREFIX}${reason.text}. ${reason.hint}` : `${name}${m("ingest.03", { exitCode: run.exitCode })}`;
    return { name, result: `exit ${run.exitCode}`, seconds: seconds(), detail: isReasonKnown ? reason.text : null, ok: false, issue };
  }
  return { name, result: "ok", seconds: seconds(), detail: null, ok: true, issue: null, counts };
}
