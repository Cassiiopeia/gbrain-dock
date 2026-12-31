// Backups of the brain and the bun global gbrain folder taken before an update or rollback, and their restore.

import { PENDING_RESTORE_FILE } from "./pending-restore.ts";
import { m } from "./i18n.ts";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { brainDir } from "./brain.ts";
import { errorMessage } from "./errors.ts";
import { readJsonObject, stamp, writeJsonAtomic } from "./fsutil.ts";
import { readInstalledGbrain, type GbrainBuild, type GbrainPackageLocation } from "./gbrain-build.ts";
import { copyDir, discardCopy, disposableCopies, isUsableBrain } from "./gbrain-restore.ts";

export const KEEP_BACKUPS = 2;

export interface BackupManifest {
  createdAt: string;
  reason: "update" | "rollback";
  build: GbrainBuild & { ref: string | null };
  globalDir: string;
  brainDir: string;
  hasPackage: boolean;
  hasBrain: boolean;
  /** false: the brain could not be read when it was backed up; kept, never offered for rollback. */
  isBrainReadable?: boolean;
}

export interface GbrainBackup {
  dir: string;
  manifest: BackupManifest;
  /** The database backup made for the same update (PostgreSQL); putting this backup back does not restore it. */
  databaseBackupName?: string;
}

export function gbrainBackupRoot(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "backups");
}

/** Move a folder; a cross-volume move copies and deletes. Retries briefly on Windows sharing errors. */
export async function moveDir(from: string, to: string, opts: { retries?: number; delayMs?: number } = {}): Promise<void> {
  mkdirSync(dirname(to), { recursive: true });
  const retries = opts.retries ?? 5;
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      // Cross-volume and sharing errors are handled below; anything else is rethrown.
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EXDEV") {
        // Another volume: copy under a partial name, so `to` is whole or absent, then remove the source.
        rmSync(`${to}.partial`, { recursive: true, force: true });
        copyDir(from, `${to}.partial`);
        renameSync(`${to}.partial`, to);
        rmSync(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        return;
      }
      // EBUSY/EPERM/EACCES: a process (an agent's gbrain hook, an editor) holds a file; wait and retry.
      if (attempt >= retries || !["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"].includes(code ?? "")) {
        throw new DockError("gbrain_files_in_use", m("rare.filesInUse", { from, to, error: errorMessage(e) }), "close programs that run gbrain (agent sessions), then try again");
      }
      await Bun.sleep(opts.delayMs ?? 500);
    }
  }
}

/** Top-level names in .gbrain that are runtime state, not data: never backed up. */
const BRAIN_SKIP = new Set([".locks", "page-locks", "run", PENDING_RESTORE_FILE]);

/** Unix-domain socket files (gbrain's IPC, e.g. brain.pglite/.gbrain-persistence.sock) cannot be read or copied on Windows. */
export function isBrainBackupPath(brain: string, src: string): boolean {
  if (dirname(src) === brain && BRAIN_SKIP.has(basename(src))) return false;
  return !src.endsWith(".sock");
}

/** Copies what the brain folder holds. A linked folder (macOS link, Windows junction) is followed: copying the link alone is no copy. */
export function copyBrainFolder(brain: string, target: string, accept: (root: string, src: string) => boolean = isBrainBackupPath): void {
  const root = realpathSync(brain);
  cpSync(root, target, { recursive: true, verbatimSymlinks: true, filter: (src) => accept(root, src) });
  // A database folder that is itself a link: its content, not the link
  const database = join(root, "brain.pglite");
  if (!lstatSync(database, { throwIfNoEntry: false })?.isSymbolicLink()) return;
  rmSync(join(target, "brain.pglite"), { force: true });
  cpSync(realpathSync(database), join(target, "brain.pglite"), { recursive: true, verbatimSymlinks: true, filter: (src) => !src.endsWith(".sock") });
}

/** A backup's brain folder that holds a brain; a copied link (0.42.1 and older, linked brain) holds none. */
export const hasBrainCopy = (folder: string): boolean => lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() === true && isUsableBrain(folder);

export function listBackups(ctx: Pick<Ctx, "stateDir">): GbrainBackup[] {
  const root = gbrainBackupRoot(ctx);
  if (!existsSync(root)) return [];
  const out: GbrainBackup[] = [];
  const discarded = new Set(disposableCopies(ctx));
  for (const name of readdirSync(root)) {
    if (!name.startsWith("gbrain-") || discarded.has(join(root, name))) continue;
    const read = readJsonObject(join(root, name, "manifest.json"));
    if (read.state === "ok") out.push({ dir: join(root, name), manifest: read.value as unknown as BackupManifest });
  }
  return out.sort((a, b) => (a.manifest.createdAt < b.manifest.createdAt ? 1 : a.manifest.createdAt > b.manifest.createdAt ? -1 : b.dir.localeCompare(a.dir)));
}

/** The newest backup with a brain that can be put back. */
export function findRollbackTarget(backups: GbrainBackup[]): GbrainBackup | null {
  return backups.find((b) => b.manifest.isBrainReadable !== false && hasBrainCopy(join(b.dir, "brain"))) ?? null;
}

/** Delete all but the newest `keep` gbrain backups; the newest one that can be rolled back to always stays. */
export function pruneBackups(ctx: Pick<Ctx, "stateDir">, keep = KEEP_BACKUPS): string[] {
  const backups = listBackups(ctx);
  const target = findRollbackTarget(backups);
  const removed: string[] = [];
  for (const backup of backups.slice(keep)) {
    if (backup.dir === target?.dir) continue;
    discardCopy(ctx, backup.dir);
    removed.push(backup.dir);
  }
  return removed;
}

/**
 * Back up the brain (copied: it stays in place) and the bun global folder. For an update the folder is moved: the
 * install then starts from an empty global folder, the way gbrain's own upgrade removes the package first. For a
 * rollback it is copied, so it stays in place. The server must be stopped.
 * beforePackageMove: called with the manifest already on disk, before the installed package leaves its place.
 */
export async function createBackup(ctx: Ctx, location: GbrainPackageLocation, reason: BackupManifest["reason"], beforePackageMove?: (backup: GbrainBackup) => void): Promise<GbrainBackup> {
  const installed = readInstalledGbrain(ctx, location);
  let dir = join(gbrainBackupRoot(ctx), `gbrain-${stamp(ctx.now())}`);
  for (let i = 2; existsSync(dir); i++) dir = join(gbrainBackupRoot(ctx), `gbrain-${stamp(ctx.now())}-${i}`);
  mkdirSync(dir, { recursive: true });
  const brain = brainDir(ctx);
  const manifest: BackupManifest = {
    createdAt: ctx.now().toISOString(),
    reason,
    build: installed ?? { version: null, commit: null, ref: null },
    globalDir: location.globalDir,
    brainDir: brain,
    hasPackage: false,
    hasBrain: false,
  };
  try {
    if (existsSync(brain)) {
      copyBrainFolder(brain, join(dir, "brain"));
      manifest.hasBrain = true;
    }
    manifest.hasPackage = existsSync(location.globalDir);
    if (manifest.hasPackage && reason !== "update") copyDir(location.globalDir, join(dir, "package"));
    // On disk before the move: a cut from here on finds the package through the manifest
    writeJsonAtomic(join(dir, "manifest.json"), manifest);
    beforePackageMove?.({ dir, manifest });
    if (manifest.hasPackage && reason === "update") await moveDir(location.globalDir, join(dir, "package"));
  } catch (e) {
    // Nothing was installed yet: put back what moved, drop the partial backup and report the cause.
    if (reason === "update" && existsSync(join(dir, "package")) && !existsSync(location.globalDir)) await moveDir(join(dir, "package"), location.globalDir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    throw e;
  }
  return { dir, manifest };
}

