// Backups of the brain and the bun global gbrain folder taken before an update or rollback, and their restore.

import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { brainDir } from "./brain.ts";
import { errorMessage } from "./errors.ts";
import { readJsonObject, stamp, writeJsonAtomic } from "./fsutil.ts";
import { readInstalledGbrain, type GbrainBuild, type GbrainPackageLocation } from "./gbrain-build.ts";
import { describeRebind, rebindRelocatedSources } from "./brain-rebind.ts";
import { makeGbrainRunner, type GbrainRunner } from "./gbrain.ts";

export const KEEP_BACKUPS = 2;

export interface BackupManifest {
  createdAt: string;
  reason: "update" | "rollback";
  build: GbrainBuild & { ref: string | null };
  globalDir: string;
  brainDir: string;
  hasPackage: boolean;
  hasBrain: boolean;
}

export interface GbrainBackup {
  dir: string;
  manifest: BackupManifest;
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
        // Another volume: copy, then remove the source.
        cpSync(from, to, { recursive: true });
        rmSync(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        return;
      }
      // EBUSY/EPERM/EACCES: a process (an agent's gbrain hook, an editor) holds a file; wait and retry.
      if (attempt >= retries || !["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"].includes(code ?? "")) {
        throw new DockError("gbrain_files_in_use", `cannot move ${from} to ${to}: ${errorMessage(e)}`, "close programs that run gbrain (agent sessions), then try again");
      }
      await Bun.sleep(opts.delayMs ?? 500);
    }
  }
}

/** Top-level names in .gbrain that are runtime state, not data: never backed up. */
const BRAIN_SKIP = new Set([".locks", "page-locks", "run"]);

/** Unix-domain socket files (gbrain's IPC, e.g. brain.pglite/.gbrain-persistence.sock) cannot be read or copied on Windows. */
export function isBrainBackupPath(brain: string, src: string): boolean {
  if (dirname(src) === brain && BRAIN_SKIP.has(basename(src))) return false;
  return !src.endsWith(".sock");
}

export function listBackups(ctx: Pick<Ctx, "stateDir">): GbrainBackup[] {
  const root = gbrainBackupRoot(ctx);
  if (!existsSync(root)) return [];
  const out: GbrainBackup[] = [];
  for (const name of readdirSync(root)) {
    if (!name.startsWith("gbrain-")) continue;
    const read = readJsonObject(join(root, name, "manifest.json"));
    if (read.state === "ok") out.push({ dir: join(root, name), manifest: read.value as unknown as BackupManifest });
  }
  return out.sort((a, b) => (a.manifest.createdAt < b.manifest.createdAt ? 1 : a.manifest.createdAt > b.manifest.createdAt ? -1 : b.dir.localeCompare(a.dir)));
}

/** Delete all but the newest `keep` gbrain backups. */
export function pruneBackups(ctx: Pick<Ctx, "stateDir">, keep = KEEP_BACKUPS): string[] {
  const removed: string[] = [];
  for (const backup of listBackups(ctx).slice(keep)) {
    rmSync(backup.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    removed.push(backup.dir);
  }
  return removed;
}

/**
 * Back up the brain (copied: it stays in place) and the bun global folder (moved: the install then starts from an
 * empty global folder, the way gbrain's own upgrade removes the package first). The server must be stopped.
 */
export async function createBackup(ctx: Ctx, location: GbrainPackageLocation, reason: BackupManifest["reason"]): Promise<GbrainBackup> {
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
      cpSync(brain, join(dir, "brain"), { recursive: true, filter: (src) => isBrainBackupPath(brain, src) });
      manifest.hasBrain = true;
    }
    if (existsSync(location.globalDir)) {
      await moveDir(location.globalDir, join(dir, "package"));
      manifest.hasPackage = true;
    }
  } catch (e) {
    // Nothing was installed yet: put back what moved, drop the partial backup and report the cause.
    if (manifest.hasPackage) await moveDir(join(dir, "package"), location.globalDir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    throw e;
  }
  writeJsonAtomic(join(dir, "manifest.json"), manifest);
  return { dir, manifest };
}

/**
 * Put a backup back: the global folder and the brain are replaced by the backup's copies, which are moved (the backup
 * is used up and deleted). The server must be stopped. A failure leaves the backup folder for a manual restore.
 */
export async function restoreBackup(ctx: Ctx, backup: GbrainBackup, opts: { gbrain?: GbrainRunner } = {}): Promise<string | null> {
  const { manifest, dir } = backup;
  const aside = (path: string) => `${path}.gbrain-dock-replaced-${stamp(ctx.now())}`;
  if (manifest.hasPackage) {
    if (existsSync(manifest.globalDir)) {
      const old = aside(manifest.globalDir);
      await moveDir(manifest.globalDir, old);
      rmSync(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    await moveDir(join(dir, "package"), manifest.globalDir);
  }
  if (manifest.hasBrain) {
    if (existsSync(manifest.brainDir)) {
      const old = aside(manifest.brainDir);
      await moveDir(manifest.brainDir, old);
      rmSync(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    await moveDir(join(dir, "brain"), manifest.brainDir);
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  // The restored brain is a copy: its source checkouts are new directories, which gbrain refuses to write until re-stamped.
  return manifest.hasBrain ? rebindAfterRestore(opts.gbrain ?? makeGbrainRunner(ctx)) : null;
}

/** Re-stamps relocated source checkouts after a brain was put back; never throws (the result says what happened). */
export async function rebindAfterRestore(gbrain: GbrainRunner): Promise<string | null> {
  if (!gbrain.locate()) return null;
  try {
    return describeRebind(await rebindRelocatedSources(gbrain));
  } catch (e) {
    // The brain is back either way; a failed re-stamp shows up as recovery_required on the next write.
    return `source re-stamp failed: ${errorMessage(e)}`;
  }
}
