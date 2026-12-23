// PostgreSQL back to the built-in database by gbrain export and import. The new brain has to be built where the
// old one was (source paths and gbrain's move record stay in a copied folder), so the old folder is renamed aside.
// A journal in Dock's state folder lets the next start put it back after a crash at any step.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { databasePassword } from "../core/database-secret.ts";
import { realProcessOps } from "../serve/proc.ts";
import { listAttachmentRows } from "./checks.ts";
import { planAttachments, uploadAttachments } from "./move-back-files.ts";
import { type FolderMark, isInsideFolder, readFolderMarks, removeFolderMarks, restoreFolderMarks } from "./move-back-sources.ts";

const LONG_TIMEOUT_MS = 6 * 60 * 60 * 1000;
/** Free space asked for, in multiples of the PostgreSQL database size (export folder plus the new database). */
const SPACE_FACTOR = 3;
const MINIMUM_FREE_BYTES = 500 * 1024 * 1024;

export type MoveBackStep = "export" | "rename" | "create" | "import" | "compare" | "embed";

export interface BrainCounts {
  pages: number;
  links: number;
  tags: number;
  timeline: number;
  facts: number;
  pagesBySource: Record<string, number>;
}

interface Journal {
  /** The Dock process doing the move: while it lives, nobody else may touch the folders. */
  pid: number;
  brainDir: string;
  asideDir: string;
  /** Ownership marks of source folders outside the brain folder, as they were */
  marks: FolderMark[];
}

const journalPath = (ctx: Ctx) => join(ctx.stateDir, "database-move-back.json");

/**
 * Puts the old brain folder back when a move back did not finish. Plain file moves only, so it works without
 * gbrain or PostgreSQL; call it before the gbrain server starts.
 */
export function recoverMoveBack(ctx: Ctx, isAlive: (pid: number) => boolean = realProcessOps.isAlive): boolean {
  if (!existsSync(journalPath(ctx))) return false;
  const journal = JSON.parse(readFileSync(journalPath(ctx), "utf8")) as Journal;
  if (journal.pid !== process.pid && isAlive(journal.pid)) return false;
  // No aside folder: the crash came before the rename and the old brain never moved
  if (existsSync(journal.asideDir)) {
    restoreFolderMarks(journal.marks);
    // Safe to remove: what is here is the half-built copy, the original is the aside folder
    rmSync(journal.brainDir, { recursive: true, force: true });
    renameSync(journal.asideDir, journal.brainDir);
  }
  rmSync(journalPath(ctx), { force: true });
  return true;
}

export function requireFreeSpace(folder: string, databaseBytes: number): void {
  const disk = statfsSync(folder);
  const needed = Math.max(databaseBytes * SPACE_FACTOR, MINIMUM_FREE_BYTES);
  const free = disk.bavail * disk.bsize;
  if (free < needed) throw new DockError("bad_request", `not enough free space: ${Math.ceil(needed / 1e6)} MB needed, ${Math.floor(free / 1e6)} MB free`);
}

async function output(runner: GbrainRunner, args: string[]): Promise<unknown> {
  const run = await runner.run(args, { timeoutMs: LONG_TIMEOUT_MS });
  if (run.exitCode !== 0) throw new DockError("internal", /^Error \[[a-z_]+\]: .*$/m.exec(run.stderr)?.[0] ?? `gbrain ${args[0]} ended with code ${run.exitCode}`);
  return run.json;
}

export async function brainCounts(runner: GbrainRunner): Promise<BrainCounts> {
  const stats = (await output(runner, ["stats", "--json"])) as { page_count: number; link_count: number; tag_count: number; timeline_entry_count: number };
  const facts = (await output(runner, ["call", "recall", JSON.stringify({ since: "1970-01-01T00:00:00Z" })])) as { total: number };
  const pagesBySource = Object.fromEntries((await listSources(runner)).map((source) => [source.id, source.page_count]));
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
}

/**
 * Exports from PostgreSQL, builds the built-in brain in place and keeps it only when the row counts match.
 * PostgreSQL is only read. The old folder stays next to the new one until the person deletes it.
 */
export async function moveBack(ctx: Ctx, runner: GbrainRunner, request: MoveBackRequest, onStep: (step: MoveBackStep) => void): Promise<{ before: BrainCounts; after: BrainCounts; asideDir: string; isSearchLimited: boolean }> {
  const { brainDir } = request;
  requireFreeSpace(dirname(brainDir), request.databaseBytes);
  const exportRoot = join(ctx.stateDir, "database-move-back-export");
  const before = await brainCounts(runner);
  const oldConfig = JSON.parse(readFileSync(join(brainDir, "config.json"), "utf8")) as Record<string, unknown>;
  // Refused here, before anything is written, when a file could not be carried
  const attachments = planAttachments(await listAttachmentRows(String(oldConfig.database_url), databasePassword(ctx) ?? ""), oldConfig.storage as { backend?: string; localPath?: string } | undefined);

  const sources = await listSources(runner);
  // gbrain makes the default source's folder itself and only accepts an identical copy elsewhere
  const defaultFolder = sources.find((source) => source.id === "default")?.local_path;
  if (defaultFolder && !isInsideFolder(brainDir, defaultFolder)) throw new DockError("bad_request", `the default source uses its own folder (${defaultFolder}), which moving back cannot keep yet; nothing was changed`);

  onStep("export");
  // Only this folder's own earlier export is cleared: gbrain refuses an occupied output path
  rmSync(exportRoot, { recursive: true, force: true });
  for (const source of sources) await output(runner, ["export", "--source", source.id, "--dir", join(exportRoot, source.id)]);
  const marks = readFolderMarks(sources.flatMap((source) => (source.local_path && !isInsideFolder(brainDir, source.local_path) ? [source.local_path] : [])));

  onStep("rename");
  // Same parent folder, so the rename stays on one disk and is all or nothing
  const asideDir = `${brainDir}.on-postgres-${ctx.now().toISOString().replace(/[:.]/g, "-")}`;
  writeTextAtomic(journalPath(ctx), JSON.stringify({ pid: process.pid, brainDir, asideDir, marks } satisfies Journal), { private: true });
  try {
    renameSync(brainDir, asideDir);
    removeFolderMarks(marks);

    onStep("create");
    // The vector column gets the width of the model the brain uses; vectors themselves are made after the switch
    const model = oldConfig.embedding_disabled !== true && typeof oldConfig.embedding_model === "string" ? oldConfig.embedding_model : null;
    const embedding = model && oldConfig.embedding_dimensions ? ["--embedding-model", model, "--embedding-dimensions", String(oldConfig.embedding_dimensions), "--skip-embed-check"] : ["--no-embedding"];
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

    onStep("compare");
    const after = await brainCounts(runner);
    const different = mismatches(before, after);
    if (different.length) throw new DockError("internal", `the copy does not match (${different.join(", ")}); nothing was changed`);

    rmSync(journalPath(ctx), { force: true }); // from here the new brain is the brain
    rmSync(exportRoot, { recursive: true, force: true });
    let isSearchLimited = false;
    if (embedding[0] !== "--no-embedding") {
      onStep("embed");
      // Outside the undo: the brain has moved, and a model that does not answer only limits search until a later run
      isSearchLimited = (await runner.run(["embed", "--stale"], { timeoutMs: LONG_TIMEOUT_MS })).exitCode !== 0;
    }
    return { before, after, asideDir, isSearchLimited };
  } catch (error) {
    // Any failure puts the old folder back before the error is passed on
    recoverMoveBack(ctx);
    throw error;
  }
}
