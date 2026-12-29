// Per-folder state of config.docsFolders for the engine API: what the runs recorded in ingest-state.json
// (document count, last import, last error) plus the run in progress.

import { readdirSync } from "node:fs";
import type { AppConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import type { DocsFolderStatus, DocsTargetStatus, MaintenanceRun } from "../core/contract.ts";
import { isDefaultDocsFolder } from "../core/docs-default.ts";
import { copyExclude, expandDocsPath, isWildcard, pathKey } from "../core/docs-folders.ts";
import { readIngestState, targetKey, type IngestStateEntry } from "./ingest.ts";
import { m } from "../core/i18n.ts";
import { keptTakenReason } from "../core/failure-reason.ts";
import { EMPTIED_CODE, errorCode, isGone, scanFolder, unreadableText, type UnreadablePart } from "./folder-read.ts";

const INGEST_STEPS = new Set(["import", "embed"]);

/** A run that imports documents (or may be about to); a summarize-only run lists just "summarize". */
function isIngestRun(run: MaintenanceRun | null): run is MaintenanceRun {
  return run !== null && (run.steps.length === 0 || run.steps.some((step) => INGEST_STEPS.has(step.name)));
}

/** Import step detail is "<source>: <folder>" optionally followed by " (...)". */
function isStepOf(detail: string | null, source: string, folder: string): boolean {
  if (!detail) return false;
  const prefix = `${source}: ${folder}`.toLowerCase();
  const text = detail.toLowerCase();
  return text === prefix || text.startsWith(`${prefix} (`);
}

/** Whether the folder itself can be listed now: "gone", what is unreadable, or null when all is well. */
function folderProblem(folder: string): "gone" | UnreadablePart | null {
  try {
    readdirSync(folder);
    return null;
  } catch (error) {
    return isGone(error) ? "gone" : { code: errorCode(error), path: "", count: 1 };
  }
}

function showUnreadable(row: DocsTargetStatus, part: UnreadablePart): DocsTargetStatus {
  return { ...row, status: "error", error: unreadableText(part), isUnreadable: true };
}

function latest(...times: (string | undefined)[]): string | null {
  const known = times.filter((time): time is string => !!time).sort();
  return known.length ? known[known.length - 1] : null;
}

function isIndexingNow(run: MaintenanceRun | null, source: string, folder: string): boolean {
  if (!isIngestRun(run)) return false;
  const finished = run.steps.some((step) => step.name === "import" && step.result !== "running" && isStepOf(step.detail, source, folder));
  if (finished) return false;
  // Before the run has compared the folders every folder may still be imported.
  if (!run.importing) return true;
  return run.importing.some((item) => item.source === source && pathKey(item.folder) === pathKey(folder));
}

function targetStatus(state: IngestStateEntry | undefined, source: string, folder: string, running: MaintenanceRun | null, scan: { extensions: string[]; exclude?: string[]; fromCopy?: string }): DocsTargetStatus {
  const lastIndexedAt = latest(state?.importedAt, state?.checkedAt);
  const row: DocsTargetStatus = { folder, counts: state?.counts, status: "idle", docCount: state?.docCount ?? null, lastIndexedAt, error: null, changed: false };
  if (scan.exclude?.length && state?.leftOutPages?.count) row.leftOutPages = state.leftOutPages;
  if (isIndexingNow(running, source, folder)) {
    row.status = "indexing";
    return row;
  }
  const problem = folderProblem(folder);
  if (problem === "gone") {
    // A folder that is gone is not a failure: the entry stays registered, shown muted with a hint to remove it.
    row.status = "missing";
    row.error = m("docs-status.01");
    return row;
  }
  if (problem) return showUnreadable(row, problem);
  if (state?.error && !state.isUnreadable && (!lastIndexedAt || (state.errorAt ?? "") >= lastIndexedAt)) {
    row.status = "error";
    row.error = state.error;
    row.reason = keptTakenReason(state.error)?.sentence;
    return row;
  }
  // Same comparison the next run makes: a folder whose fingerprint differs from the last import has changes waiting.
  const now = scanFolder(folder, scan);
  if (now?.leftOut) return showUnreadable(row, now.leftOut);
  if (now?.unreadable) return showUnreadable(row, now.unreadable);
  if (now?.isEmpty && state?.docCount) return showUnreadable(row, { code: EMPTIED_CODE, path: "", count: 1 });
  row.changed = now !== null && state?.fingerprint !== now.fingerprint;
  return row;
}

/** Every docs folder entry with the folders it stands for, in config order. */
export function docsFolderStatus(ctx: Ctx, config: AppConfig, running: MaintenanceRun | null): DocsFolderStatus[] {
  const state = readIngestState(ctx);
  return config.docsFolders.map((entry) => ({
    path: entry.path,
    source: entry.source,
    extensions: entry.extensions,
    wildcard: isWildcard(entry.path),
    isDefault: isDefaultDocsFolder(ctx, entry.path),
    targets: expandDocsPath(entry.path).map((folder) => targetStatus(state[targetKey({ source: entry.source, folder })], entry.source, folder, running, { extensions: entry.extensions, exclude: entry.exclude, fromCopy: copyExclude(entry) })),
  }));
}

/** The folder to open for a request: a registered plain path or a folder a "*" entry expands to; null otherwise. */
export function registeredDocsFolder(config: AppConfig, path: string): string | null {
  const wanted = pathKey(path);
  for (const entry of config.docsFolders) {
    for (const folder of expandDocsPath(entry.path)) if (pathKey(folder) === wanted) return folder;
  }
  return null;
}
