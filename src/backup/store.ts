// Where brain backups live and what each says about itself: <state>/backups/brain-<time>/backup.json.
// A folder being written ends in ".partial" and is never listed.

import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, rmSync, unlinkSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { brainConfigPath } from "../core/brain.ts";
import { readJsonObject } from "../core/fsutil.ts";
import type { FolderMark } from "../database/move-back-sources.ts";
import type { Ctx } from "../core/context.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";

export const BACKUP_PREFIX = "brain-";
export const PARTIAL_SUFFIX = ".partial";
export const INFO_FILE = "backup.json";
/** Inside a backup: the brain folder, the database dump and attachments kept outside the brain folder */
export const BRAIN_PART = "brain";
export const DUMP_PART = "database.dump";
export const STORAGE_PART = "storage";

export interface BackupInfo {
  createdAt: string;
  engine: "pglite" | "postgres";
  gbrainVersion: string;
  schemaVersion: string;
  counts: Record<string, number>;
  /** 2: counts.facts of a built-in brain is every fact row; missing: what recall answered (an earlier version's count) */
  factsRule?: 2;
  bytes: number;
  /** Attachments kept somewhere Dock cannot copy (S3, Supabase): the backend's name */
  excludedStorage: string | null;
  /** Attachment folder outside the brain folder, copied into the backup */
  storagePath: string | null;
  /** Source folders outside the brain folder and their ownership marks, as they were for this brain */
  outsideFolders: string[];
  marks: FolderMark[];
  /** "update": made before a gbrain update; only these are ever pruned. */
  madeBy?: "update";
}

export interface Backup extends BackupInfo {
  name: string;
  /** Made by 0.42.1 or older from a linked brain: only the link was copied, so there is nothing to restore */
  hasNoBrain: boolean;
}

export const isLinkOnlyCopy = (brainCopy: string) => lstatSync(brainCopy, { throwIfNoEntry: false })?.isSymbolicLink() === true;

export const backupFolder = (ctx: Pick<Ctx, "stateDir">, name: string) => join(gbrainBackupRoot(ctx), name);

export function listBrainBackups(ctx: Pick<Ctx, "stateDir">): Backup[] {
  const root = gbrainBackupRoot(ctx);
  if (!existsSync(root)) return [];
  const names = readdirSync(root).filter((name) => name.startsWith(BACKUP_PREFIX) && !name.endsWith(PARTIAL_SUFFIX));
  return names
    .flatMap((name) => {
      try {
        return [{ name, ...(JSON.parse(readFileSync(join(root, name, INFO_FILE), "utf8")) as BackupInfo), hasNoBrain: isLinkOnlyCopy(join(root, name, BRAIN_PART)) }];
      } catch {
        return []; // without its description it is not a backup
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Database backups updates made that stay; a backup the person made is never counted or removed. */
export const KEEP_UPDATE_BACKUPS = 3;

/** After an update that was verified: the older backups made by updates go. */
export function pruneUpdateBackups(ctx: Pick<Ctx, "stateDir">, remove: (path: string) => void): string[] {
  const old = listBrainBackups(ctx).filter((backup) => backup.madeBy === "update").slice(KEEP_UPDATE_BACKUPS);
  for (const { name } of old) remove(backupFolder(ctx, name));
  return old.map((backup) => backup.name);
}

const CHECK_COPY_DATABASE = /^brain-[^/\\]+\.partial[/\\]verify[/\\]\.gbrain[/\\]brain\.pglite$/;

/** A database path inside a backup's check copy: only the 0.42.1 fault puts the brain's settings there. */
export const isCheckCopyDatabase = (ctx: Pick<Ctx, "stateDir">, database: string) => CHECK_COPY_DATABASE.test(relative(resolve(gbrainBackupRoot(ctx)), resolve(database)));

/** Deletes a tree without ever going through a link or junction in it: each link is removed before its folder. */
export function removeKeepingLinkTargets(path: string): void {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return;
  if (entry.isSymbolicLink()) return unlinkSync(path);
  if (!entry.isDirectory()) return rmSync(path, { force: true });
  for (const name of readdirSync(path)) removeKeepingLinkTargets(join(path, name));
  rmdirSync(path);
}

const isRealFolder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/**
 * Whether the check copy of a partial backup holds a database gbrain may have saved pages into: the settings in use
 * point into it, or it has a database without settings (0.42.1 and older pointed a linked brain there).
 * A real `brain` folder beside it means the brain was copied whole, not as a link: then it is an unfinished check copy.
 */
export function isStrayCheckCopy(partial: string, pointed: string): boolean {
  const copy = join(partial, "verify", ".gbrain");
  // A link here is a check that was cut off: what it leads to is the real brain
  if (!isRealFolder(copy) || !existsSync(join(copy, "brain.pglite"))) return false;
  if (pointed && resolve(pointed).startsWith(resolve(partial) + sep)) return true;
  return !existsSync(join(copy, "config.json")) && !isRealFolder(join(partial, BRAIN_PART));
}

/** The settings in use point into the folder, or it holds a stray database. */
function holdsBrainPages(ctx: Pick<Ctx, "gbrainHome">, folder: string): boolean {
  const config = readJsonObject(brainConfigPath(ctx));
  const pointed = config.state === "ok" && typeof config.value.database_path === "string" ? config.value.database_path : "";
  return (!!pointed && resolve(pointed).startsWith(resolve(folder) + sep)) || isStrayCheckCopy(folder, pointed);
}

/** Deletes `target` (the partial backup or something inside it) unless that backup folder holds pages. */
export function removeUnlessHoldingPages(ctx: Pick<Ctx, "gbrainHome">, partial: string, target: string): void {
  if (holdsBrainPages(ctx, partial)) return;
  // The check copy first: a cut removal must not leave it looking like a stray database, its `brain` already gone
  if (target === partial) removeKeepingLinkTargets(join(partial, "verify"));
  removeKeepingLinkTargets(target);
}

/** Folders left by a backup that was cut off. */
export function removePartialBackups(ctx: Pick<Ctx, "stateDir" | "gbrainHome">): void {
  const root = gbrainBackupRoot(ctx);
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) if (name.startsWith(BACKUP_PREFIX) && name.endsWith(PARTIAL_SUFFIX)) removeUnlessHoldingPages(ctx, join(root, name), join(root, name));
}
