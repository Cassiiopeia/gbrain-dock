import { copyFileSync, cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { brainDir, inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { readJsonObject, stamp, writeJsonAtomic } from "../core/fsutil.ts";
import { isBrainWrittenSince } from "../core/brain-written-since.ts";
import { discardCopy } from "../core/gbrain-restore.ts";
import { readInstallManifest } from "../uninstall/manifest.ts";
import { dockBrainHome } from "./dock-brain-home.ts";
import { isUsersOwnGbrain } from "./existing-gbrain-hold.ts";

export function canChangeEmbedding(ctx: Ctx): boolean {
  const brain = inspectBrain(ctx);
  if (!brain.initialized) return brain.configFile.state === "missing";
  const dir = brainDir(ctx);
  if (brain.engine !== "pglite" || !brain.databasePath || resolve(brain.databasePath) !== resolve(dir, "brain.pglite")) return false;
  if (ctx.config.paths.gbrainHome && resolve(ctx.gbrainHome) !== resolve(dockBrainHome(ctx))) return false;
  if (isUsersOwnGbrain(ctx) || [ctx.gbrainHome, dir, brain.databasePath].some((path) => lstatSync(path).isSymbolicLink())) return false;
  return readInstallManifest(ctx).some((item) => item.kind === "brain-folder" && item.ref === dir);
}

const SNAPSHOT_PREFIX = ".dock-embedding-";
/** Written after the copy is whole, removed once it is not needed: only a marked snapshot is ever put back */
const MARKER_NAME = "previous.json";

interface SnapshotMarker {
  settings: [string[], unknown][];
  /** The live undo failed and Dock went on with the brain: put back by itself only while nothing was written since */
  isRollbackFailed?: boolean;
  /** The change went through and only the marker could not be removed */
  isDone?: boolean;
}

export interface CutEmbeddingChange {
  root: string;
  previous: [string[], unknown][];
  /** The person has to say which brain stays */
  isWaiting: boolean;
}

/** Puts the snapshot's database and settings back; safe to run again after a cut. */
function putSnapshotBack(ctx: Ctx, root: string): void {
  const db = join(brainDir(ctx), "brain.pglite");
  const saved = join(root, "before");
  if (existsSync(saved)) {
    const partial = join(root, "partial");
    rmSync(partial, { recursive: true, force: true });
    if (existsSync(db)) renameSync(db, partial);
    try {
      renameSync(saved, db);
    } catch (error) {
      // Keep a usable brain in place and retain the snapshot if swapping it back fails.
      renameSync(partial, db);
      throw error;
    }
  }
  if (existsSync(join(root, "config.json"))) renameSync(join(root, "config.json"), join(brainDir(ctx), "config.json"));
}

function readMarker(root: string): SnapshotMarker | null {
  const read = readJsonObject(join(root, MARKER_NAME));
  return read.state === "ok" ? (read.value as unknown as SnapshotMarker) : null;
}

function addToMarker(root: string, flag: Partial<SnapshotMarker>): void {
  const marker = readMarker(root);
  if (!marker) return;
  try {
    writeJsonAtomic(join(root, MARKER_NAME), { ...marker, ...flag });
  } catch {
    // The disk or the file refuses: the caller's own error matters more, and recovery keeps whatever it replaces
  }
}

/** Snapshots a cut or failed change left behind, with the Dock settings from before it. */
export function findCutEmbeddingChanges(ctx: Ctx): CutEmbeddingChange[] {
  const dir = brainDir(ctx);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith(SNAPSHOT_PREFIX)).flatMap((name) => {
    const root = join(dir, name);
    const marker = readMarker(root);
    if (!marker || marker.isDone) return [];
    // The marker's own write time is when the undo failed
    const isWaiting = marker.isRollbackFailed === true && isBrainWrittenSince(ctx, statSync(join(root, MARKER_NAME)).mtimeMs);
    return [{ root, previous: marker.settings, isWaiting }];
  });
}

export interface UndoSteps {
  /** Restores the settings while the snapshot is still marked, so a second cut repeats both */
  afterSwap?: () => void;
  /** The replaced database may hold memories saved since: it stays beside the brain folder */
  isReplacedKept?: boolean;
}

/** Returns where the replaced database was kept, or null. */
export function undoCutEmbeddingChange(ctx: Ctx, root: string, { afterSwap, isReplacedKept }: UndoSteps = {}): string | null {
  putSnapshotBack(ctx, root);
  afterSwap?.();
  const partial = join(root, "partial");
  let kept: string | null = null;
  if (isReplacedKept && existsSync(partial)) {
    kept = `${brainDir(ctx)}.dock-embedding-replaced-${stamp(ctx.now())}`;
    renameSync(partial, kept);
  }
  rmSync(join(root, MARKER_NAME), { force: true });
  discardCopy(ctx, root);
  return kept;
}

/** The person keeps the brain in use: the snapshot stays on disk and is never put back. */
export const keepCurrentBrain = (root: string): void => rmSync(join(root, MARKER_NAME), { force: true });

// A sibling on the same volume lets rollback swap directories while the queue still owns the brain.
export function prepareEmbeddingBackup(ctx: Ctx, previousSettings: [string[], unknown][]) {
  if (!canChangeEmbedding(ctx) || !inspectBrain(ctx).initialized) throw new DockError("bad_request", m("embedding.error.owner"));
  const dir = brainDir(ctx);
  const db = join(dir, "brain.pglite");
  const config = join(dir, "config.json");
  const root = mkdtempSync(join(dir, SNAPSHOT_PREFIX));
  const saved = join(root, "before");
  try {
    // Only schema, vectors and settings can change. Replacing content/ would invalidate checkout identities.
    copyFileSync(config, join(root, "config.json"));
    cpSync(db, saved, { recursive: true, verbatimSymlinks: true, filter: (path) =>
      ![".gbrain-persistence.sock", ".gbrain-resolve.sock"].includes(basename(path)) });
    writeJsonAtomic(join(root, MARKER_NAME), { settings: previousSettings } satisfies SnapshotMarker);
  } catch (error) {
    // Only an incomplete snapshot exists. The active brain has not been touched.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    release() {
      // Unmarked first: a removal that fails must not undo a finished change at the next start
      try {
        rmSync(join(root, MARKER_NAME), { force: true });
      } catch {
        // The change itself succeeded: the marker says so instead of failing the job
        addToMarker(root, { isDone: true });
      }
      discardCopy(ctx, root);
    },
    rollback(afterSwap?: () => void) {
      try {
        undoCutEmbeddingChange(ctx, root, { afterSwap });
      } catch (error) {
        // Dock goes on with this brain: the next start must not put the old one over what is saved now
        addToMarker(root, { isRollbackFailed: true });
        throw error;
      }
    },
  };
}
