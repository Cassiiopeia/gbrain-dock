import { copyFileSync, cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { brainDir, inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { writeJsonAtomic, readJsonObject } from "../core/fsutil.ts";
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

/** Snapshots a cut change left behind, with the Dock settings from before it. */
export function findCutEmbeddingChanges(ctx: Ctx): { root: string; previous: [string[], unknown][] }[] {
  const dir = brainDir(ctx);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.startsWith(SNAPSHOT_PREFIX)).flatMap((name) => {
    const marker = readJsonObject(join(dir, name, MARKER_NAME));
    return marker.state === "ok" ? [{ root: join(dir, name), previous: marker.value.settings as [string[], unknown][] }] : [];
  });
}

/** `afterSwap` restores the settings while the snapshot is still marked, so a second cut repeats both. */
export function undoCutEmbeddingChange(ctx: Ctx, root: string, afterSwap?: () => void): void {
  putSnapshotBack(ctx, root);
  afterSwap?.();
  rmSync(join(root, MARKER_NAME), { force: true });
  discardCopy(ctx, root);
}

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
    writeJsonAtomic(join(root, MARKER_NAME), { settings: previousSettings });
  } catch (error) {
    // Only an incomplete snapshot exists. The active brain has not been touched.
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    release() {
      // Unmarked first: a removal that fails must not undo a finished change at the next start
      rmSync(join(root, MARKER_NAME), { force: true });
      discardCopy(ctx, root);
    },
    rollback: () => undoCutEmbeddingChange(ctx, root),
  };
}
