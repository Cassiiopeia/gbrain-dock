// PostgreSQL back to the built-in database by gbrain export and import (database-only rows: move-back-carry). The new brain has to be built where the
// old one was (source paths and gbrain's move record stay in a copied folder), so the old folder is renamed aside.
// A journal in Dock's state folder lets the next start put it back after a crash at any step.

import { refuseWhileRepairOpen } from "../core/pending-restore.ts";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { databasePassword } from "../core/database-secret.ts";
import { isBrainMadeByDock, recordSetAside } from "../uninstall/manifest.ts";
import { asideFolderPath } from "./aside-folder.ts";
import { listAttachmentRows } from "./checks.ts";
import { carryDatabaseOnlyRows, readDatabaseOnlyRows } from "./move-back-carry.ts";
import { planAttachments, uploadAttachments } from "./move-back-files.ts";
import { readInventory } from "./move-back-inventory.ts";
import { exportFolder, MARKS_COPY_NAME, markSwitched, recoverMoveBack, writeJournal } from "./move-back-journal.ts";
import { isInsideFolder, readFolderMarks, removeFolderMarks } from "./move-back-sources.ts";
import { MoveRefusal } from "./move-refusal.ts";

const LONG_TIMEOUT_MS = 6 * 60 * 60 * 1000;
/** Free space asked for, in multiples of the PostgreSQL database size (export folder plus the new database). */
const SPACE_FACTOR = 3;
const MINIMUM_FREE_BYTES = 500 * 1024 * 1024;

/** recall answers at most this many; the exact comparison is made on the rows (move-back-carry) */
const RECALL_LIMIT = 100;

export type MoveBackStep = "export" | "rename" | "create" | "import" | "compare" | "embed";

export interface BrainCounts {
  pages: number;
  links: number;
  tags: number;
  timeline: number;
  facts: number;
  /** Rows in PostgreSQL that must be in the new brain; only move-back knows them */
  factRecords?: number;
  withdrawalRecords?: number;
  pagesBySource: Record<string, number>;
}

export function requireFreeSpace(folder: string, databaseBytes: number): void {
  const disk = statfsSync(folder);
  const needed = Math.max(databaseBytes * SPACE_FACTOR, MINIMUM_FREE_BYTES);
  const free = disk.bavail * disk.bsize;
  const values = { needed: Math.ceil(needed / 1e6), free: Math.floor(free / 1e6) };
  if (free < needed) throw new MoveRefusal("space", `not enough free space: ${values.needed} MB needed, ${values.free} MB free`, values);
}

async function output(runner: GbrainRunner, args: string[]): Promise<unknown> {
  const run = await runner.run(args, { timeoutMs: LONG_TIMEOUT_MS });
  if (run.exitCode !== 0) throw new DockError("internal", /^Error \[[a-z_]+\]: .*$/m.exec(run.stderr)?.[0] ?? `gbrain ${args[0]} ended with code ${run.exitCode}`);
  return run.json;
}

/** includeUndated: facts without an event date too (a backup made earlier counted without them) */
export async function brainCounts(runner: GbrainRunner, { includeUndated = false } = {}): Promise<BrainCounts> {
  const stats = (await output(runner, ["stats", "--json"])) as { page_count: number; link_count: number; tag_count: number; timeline_entry_count: number };
  const recallParams = { since: "1970-01-01T00:00:00Z", ...(includeUndated ? { include_undated: true, limit: RECALL_LIMIT } : {}) };
  const facts = (await output(runner, ["call", "recall", JSON.stringify(recallParams)])) as { total: number };
  const pagesBySource = Object.fromEntries((await listSources(runner)).map((source) => [source.id, source.page_count]));
  // A missing number would equal another missing number and pass the comparison
  if (![stats.page_count, stats.link_count, stats.tag_count, stats.timeline_entry_count, facts.total].every(Number.isInteger)) throw new DockError("internal", "gbrain did not say how many rows the brain has");
  return { pages: stats.page_count, links: stats.link_count, tags: stats.tag_count, timeline: stats.timeline_entry_count, facts: facts.total, pagesBySource };
}

interface Source {
  id: string;
  local_path: string | null;
  page_count: number;
}

const listSources = async (runner: GbrainRunner) => ((await output(runner, ["sources", "list", "--json"])) as { sources: Source[] }).sources;

/** Totals and each source on its own, as "name before -> after" lines */
function mismatches(before: BrainCounts, after: BrainCounts): string[] {
  const flat = ({ pagesBySource, ...totals }: BrainCounts) => ({ ...totals, ...Object.fromEntries(Object.entries(pagesBySource).map(([id, pages]) => [`pages in ${id}`, pages])) }) as Record<string, number>;
  const [was, is] = [flat(before), flat(after)];
  return Object.keys(was)
    // Links are derived again from the pages, so more than before is fine; anything less is a loss
    .filter((name) => (name === "links" ? (is[name] ?? 0) < (was[name] ?? 0) : was[name] !== is[name]))
    .map((name) => `${name} ${was[name]} -> ${is[name] ?? 0}`);
}

export interface MoveBackRequest {
  /** <gbrain home>/.gbrain */
  brainDir: string;
  databaseBytes: number;
  /** The inventory's confirmation the person said yes to; needed when something they made stays behind. */
  confirmation?: string | null;
  /** Runs right after the switch, before the long re-embedding: the new brain has no token yet. Must not throw: the move is done. */
  onSwitched: () => Promise<void>;
  /** Row counts for the log: before the export and after the import. Must not throw. */
  onCounts?: (stage: "before" | "after", counts: BrainCounts) => void;
}

/**
 * Exports from PostgreSQL, builds the built-in brain in place and keeps it only when the row counts match.
 * Refused at the start while something cannot be carried, or what the person made is not confirmed. PostgreSQL is only read; the old folder is kept.
 */
export async function moveBack(ctx: Ctx, runner: GbrainRunner, request: MoveBackRequest, onStep: (step: MoveBackStep) => void): Promise<{ before: BrainCounts; after: BrainCounts; asideDir: string; isSearchLimited: boolean }> {
  // A restore or move left unfinished is undone first: a new journal would forget where the old brain is
  refuseWhileRepairOpen(ctx);
  await recoverMoveBack(ctx);
  const { brainDir } = request;
  requireFreeSpace(dirname(brainDir), request.databaseBytes);
  const exportRoot = exportFolder(ctx);
  const before = await brainCounts(runner, { includeUndated: true });
  request.onCounts?.("before", before);
  const oldConfig = JSON.parse(readFileSync(join(brainDir, "config.json"), "utf8")) as Record<string, unknown>;
  const databaseUrl = String(oldConfig.database_url);
  const readPostgres = () => readInventory(databaseUrl, databasePassword(ctx) ?? "", brainDir);
  const first = await readPostgres();
  const blocking = first.leftBehind.filter((item) => item.isBlocking);
  if (blocking.length) {
    const details = blocking.map((item) => `${item.kind} ${item.count}${item.tables ? ` (${item.tables})` : ""}`).join(", ");
    throw new MoveRefusal("notCarried", `the built-in database cannot take over ${details}; nothing was changed`, { details });
  }
  if (first.confirmation && request.confirmation !== first.confirmation) {
    const details = first.leftBehind.filter((item) => item.needsConfirmation).map((item) => `${item.kind} ${item.count}`).join(", ");
    throw new MoveRefusal("unconfirmed", `not confirmed: ${details} would stay only in PostgreSQL; nothing was changed`, { details });
  }
  const databaseOnly = await readDatabaseOnlyRows(databaseUrl, databasePassword(ctx) ?? "");
  // Refused here, before anything is written, when a file could not be carried
  const attachments = planAttachments(await listAttachmentRows(databaseUrl, databasePassword(ctx) ?? ""), oldConfig.storage as { backend?: string; localPath?: string } | undefined);

  const sources = await listSources(runner);
  // gbrain makes the default source's folder itself and only accepts an identical copy elsewhere
  const defaultFolder = sources.find((source) => source.id === "default")?.local_path;
  if (defaultFolder && !isInsideFolder(brainDir, defaultFolder)) throw new MoveRefusal("defaultFolder", `the default source uses its own folder (${defaultFolder}), which moving back cannot keep yet; nothing was changed`, { path: defaultFolder });

  const marks = readFolderMarks(sources.flatMap((source) => (source.local_path && !isInsideFolder(brainDir, source.local_path) ? [source.local_path] : [])));

  // Same parent folder, so the rename stays on one disk and is all or nothing
  const asideDir = asideFolderPath(brainDir, ctx.now());
  // Asked before the rename: the folder made in its place is new and would pass for Dock's own
  const isDocksBrain = isBrainMadeByDock(ctx, brainDir);
  let embedding: string[] = ["--no-embedding"];
  let after: BrainCounts;
  try {
    onStep("export");
    // Only this folder's own earlier export is cleared: gbrain refuses an occupied output path
    rmSync(exportRoot, { recursive: true, force: true });
    // A full plain copy of the brain: nobody else may read it
    mkdirSync(exportRoot, { recursive: true, mode: 0o700 });
    chmodSync(exportRoot, 0o700);
    for (const source of sources) await output(runner, ["export", "--source", source.id, "--dir", join(exportRoot, source.id)]);

    onStep("rename");
    writeJournal(ctx, { pid: process.pid, brainDir, asideDir, marks });
    renameSync(brainDir, asideDir);
    recordSetAside(ctx, brainDir, asideDir, isDocksBrain);
    writeTextAtomic(join(asideDir, MARKS_COPY_NAME), JSON.stringify(marks, null, 2), { private: true });
    removeFolderMarks(marks);

    onStep("create");
    // The vector column gets the width of the model the brain uses; vectors themselves are made after the switch
    const model = oldConfig.embedding_disabled !== true && typeof oldConfig.embedding_model === "string" ? oldConfig.embedding_model : null;
    embedding = model && oldConfig.embedding_dimensions ? ["--embedding-model", model, "--embedding-dimensions", String(oldConfig.embedding_dimensions), "--skip-embed-check"] : ["--no-embedding"];
    await output(runner, ["init", "--pglite", ...embedding]);
    const configPath = join(brainDir, "config.json");
    const fresh = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>;
    const { database_url: _droppedUrl, ...settings } = oldConfig;
    writeTextAtomic(configPath, JSON.stringify({ ...settings, engine: fresh.engine, database_path: fresh.database_path }, null, 2));

    onStep("import");
    for (const source of sources) {
      if (source.id !== "default") {
        // A content folder that lived inside the old brain folder gets the same place in the new one
        const path = source.local_path ?? join(brainDir, "content", source.id);
        mkdirSync(path, { recursive: true });
        await output(runner, ["sources", "add", source.id, "--path", path, "--force"]);
      }
      await output(runner, ["import", join(exportRoot, source.id), "--source", source.id, "--no-embed", "--allow-noncanonical-root"]);
    }
    await output(runner, ["extract", "links", "--source", "db"]);
    await uploadAttachments(attachments, { brainDir, asideDir, stageDir: join(exportRoot, "attachments") }, (sourceId, params) => output(runner, ["call", "--source", sourceId, "file_upload", JSON.stringify(params)]));

    // Stays inside the undo: a row that cannot be written ends the move with PostgreSQL still in use
    const carried = await carryDatabaseOnlyRows(runner, databaseOnly, exportRoot);

    onStep("compare");
    after = { ...(await brainCounts(runner, { includeUndated: true })), ...carried };
    request.onCounts?.("after", after);
    const expected = { ...before, ...first.live, factRecords: databaseOnly.facts.length, withdrawalRecords: databaseOnly.withdrawals.length };
    const different = mismatches(expected, after);
    if (different.length) throw new MoveRefusal("mismatch", `the copy does not match (${different.join(", ")}); nothing was changed`, { details: different.join(", ") });

    // Someone else may have written to PostgreSQL since the export
    if ((await readPostgres()).fingerprint !== first.fingerprint) throw new MoveRefusal("changed", "the PostgreSQL brain changed during the move; nothing was changed");
    markSwitched(ctx);
  } catch (error) {
    // Any failure puts the old folder back before the error is passed on
    await recoverMoveBack(ctx);
    throw error;
  }

  await request.onSwitched();
  let isSearchLimited = false;
  if (embedding[0] !== "--no-embedding") {
    onStep("embed");
    // Outside the undo: the brain has moved, and a model that does not answer only limits search until a later run
    isSearchLimited = (await runner.run(["embed", "--stale"], { timeoutMs: LONG_TIMEOUT_MS })).exitCode !== 0;
  }
  return { before, after, asideDir, isSearchLimited };
}
