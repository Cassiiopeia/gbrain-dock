// The support export: one zip with every log file, the merged log, the settings and a diagnostics summary. Everything
// in it is masked (mask.ts) before it is written; the zip is built in <stateDir>/tmp and removed after it was sent.

import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { loadConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { m } from "../core/i18n.ts";
import { PRODUCT_NAME } from "../core/product.ts";
import { redactValue } from "../core/redact.ts";
import { VERSION } from "../version.ts";
import type { JobSummary } from "../serve/job-log.ts";
import { makeMasker, type Masker } from "./mask.ts";
import { formatEntry, isoToEpoch, type LogEntry } from "./parse.ts";
import { MAX_LIMIT, queryLogs } from "./merge.ts";
import { pruneOldLogs } from "./retention.ts";
import { listChain, LOG_SOURCE_IDS, logSources, strayLogFiles } from "./sources.ts";
import { ZipWriter } from "./zip.ts";

/** Entries of merged.log (the newest ones; the single files hold the rest). */
export const MERGED_EXPORT_ENTRIES = 20_000;
/** One log file is exported up to this many bytes from its end. */
const FILE_EXPORT_BYTES = 8 * 1024 * 1024;
const STALE_EXPORT_MS = 60 * 60_000;

export interface ExportDeps {
  /** What the zip's diagnostics.json adds: status, doctor result ... (anything JSON-serialisable). */
  diagnostics: () => Promise<Record<string, unknown>>;
  /** Stored secret values; a log line holding one is masked even without a key name next to it. */
  secrets: () => Promise<(string | null | undefined)[]>;
  now?: () => Date;
}

export function exportDir(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "tmp");
}

function tailText(path: string, maxBytes: number): string {
  const size = statSync(path).size;
  if (size <= maxBytes) return readFileSync(path, "utf8");
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(maxBytes);
    readSync(fd, buffer, 0, maxBytes, size - maxBytes);
    const text = buffer.toString("utf8");
    return `${m("logs.truncatedHead", { bytes: size - maxBytes })}\n${text.slice(text.indexOf("\n") + 1)}`;
  } finally {
    closeSync(fd);
  }
}

/** Removes zips an earlier export left behind (a download that was cancelled); returns how many. */
export function removeStaleExports(ctx: Pick<Ctx, "stateDir">, now: number): number {
  const dir = exportDir(ctx);
  if (!existsSync(dir)) return 0;
  let removed = 0;
  for (const name of readdirSync(dir)) {
    if (!new RegExp(`^${PRODUCT_NAME}-logs-.*\\.zip$`).test(name)) continue;
    try {
      if (now - statSync(join(dir, name)).mtimeMs > STALE_EXPORT_MS) {
        rmSync(join(dir, name), { force: true });
        removed++;
      }
    } catch {
      // Gone or locked: the next export tries again.
    }
  }
  return removed;
}

function mergedLog(ctx: Pick<Ctx, "stateDir">, mask: Masker, sources: string[]): string {
  const lines: string[] = [];
  let cursor: string | null = null;
  while (lines.length < MERGED_EXPORT_ENTRIES) {
    const page = queryLogs(ctx, { limit: MAX_LIMIT, cursor, order: "desc", sources, maxScan: 200_000 });
    for (const view of page.entries) {
      const entry: LogEntry = { ts: isoToEpoch(view.ts), level: view.level, source: view.source, tag: view.tag, message: view.message };
      lines.push(formatEntry(entry));
    }
    cursor = page.next;
    if (!cursor) break;
  }
  // Newest first while reading; the file reads oldest to newest like every log.
  return mask(`${lines.reverse().join("\n")}\n`);
}

function configText(ctx: Pick<Ctx, "stateDir">, mask: Masker): string {
  const path = join(ctx.stateDir, "config.json");
  if (!existsSync(path)) return "{}\n";
  const text = readFileSync(path, "utf8");
  try {
    return mask(`${JSON.stringify(redactValue(JSON.parse(text)), null, 2)}\n`);
  } catch {
    // A config.json that is not JSON is exported as text (masked): that is what the support person needs to see.
    return mask(text);
  }
}

/** The export README, followed by one line per recent background job so the cause of a failure is read first. */
function readme(recentJobs: unknown): string {
  const jobs = Array.isArray(recentJobs) ? (recentJobs as JobSummary[]) : [];
  const lines = jobs.map((job) => `- ${job.finishedAt} ${job.kind} ${job.id} ${job.result} (${job.seconds}s)${job.cause ? `: ${job.cause}` : ""}`);
  return [m("logs.readme", { entries: MERGED_EXPORT_ENTRIES }), ...lines].join("\n") + "\n";
}

/** Builds the zip and returns its path; the caller deletes it once it was sent. */
export async function exportLogs(ctx: Pick<Ctx, "stateDir" | "home" | "installDir">, deps: ExportDeps): Promise<{ path: string; filename: string }> {
  const now = (deps.now ?? (() => new Date()))();
  const mask = makeMasker(ctx, await deps.secrets());
  const dir = exportDir(ctx);
  mkdirSync(dir, { recursive: true });
  removeStaleExports(ctx, now.getTime());
  const filename = `${PRODUCT_NAME}-logs-${now.toISOString().replace(/[:.]/g, "-")}.zip`;
  const path = join(dir, filename);
  const zip = new ZipWriter(path);
  try {
    const collected: Record<string, unknown> = await deps.diagnostics();
    zip.add("README.txt", mask(readme(collected.recentJobs)), now);
    pruneOldLogs(ctx, now.getTime());
    const sources = loadConfig(ctx.stateDir).logs.exportSources;
    zip.add("merged.log", mergedLog(ctx, mask, sources), now);
    zip.add("config.json", configText(ctx, mask), now);
    const diagnostics = { createdAt: now.toISOString(), version: VERSION, platform: process.platform, bun: Bun.version, ...collected };
    zip.add("diagnostics.json", mask(`${JSON.stringify(diagnostics, null, 2)}\n`), now);
    const chosen = logSources(ctx).filter((source) => sources.includes(source.id));
    // Files of no known source go along only when nothing was left out.
    const stray = chosen.length === LOG_SOURCE_IDS.length ? strayLogFiles(ctx) : [];
    const files = [...chosen.flatMap((source) => listChain(source)), ...stray];
    for (const file of files) zip.add(`logs/${basename(file.path)}`, mask(tailText(file.path, FILE_EXPORT_BYTES)), new Date(file.mtimeMs));
    if (!files.length) zip.add("logs/(empty).txt", m("logs.empty") + "\n", now);
  } catch (error) {
    // A half-written zip must not stay behind.
    zip.finish();
    rmSync(path, { force: true });
    throw error;
  }
  zip.finish();
  return { path, filename };
}

