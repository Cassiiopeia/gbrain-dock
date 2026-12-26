// Where brain backups live and what each says about itself: <state>/backups/brain-<time>/backup.json.
// A folder being written ends in ".partial" and is never listed.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { brainConfigPath, brainDir } from "../core/brain.ts";
import { readJsonObject } from "../core/fsutil.ts";
import type { FolderMark } from "../database/move-back-sources.ts";
import type { Ctx } from "../core/context.ts";
import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { isLink, removeKeepingLinkTargets } from "../core/links.ts";
import { isSameFile } from "../core/same-file.ts";

export const BACKUP_PREFIX = "brain-";
/** Throwaway copies made to count a brain before a restore: never pages saved in the wrong place. */
export const COUNT_PREFIX = `${BACKUP_PREFIX}count-`;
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

export const isLinkOnlyCopy = (brainCopy: string) => isLink(brainCopy);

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

const isRealFolder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** Whether the path goes through the folder, as written or through links; null when a link cannot be followed. */
export function pointsInto(folder: string, pointed: string): boolean | null {
  if (!pointed) return false;
  if (resolve(pointed).startsWith(resolve(folder) + sep)) return true;
  try {
    return realpathSync(pointed).startsWith(realpathSync(folder) + sep);
  } catch (error) {
    // Nothing there is in no folder; anything else leaves it open
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? false : null;
  }
}

export const strayReportPath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "stray-database.json");

/** A repair wrote this partial backup down to be moved out and has not moved it yet. */
function awaitsMove(ctx: Pick<Ctx, "stateDir">, partial: string): boolean {
  const report = readJsonObject(strayReportPath(ctx));
  const kept = report.state === "ok" && Array.isArray(report.value.kept) ? (report.value.kept as { from: string; folder: string }[]) : [];
  return kept.some((entry) => entry.from === partial && !existsSync(entry.folder));
}

/** A link to the database the brain uses is no second database: nothing was saved apart from it. */
function isLinkToDatabaseInUse(partial: string, database: string, pointed: string, brain: string): boolean {
  if (!isLink(database)) return false;
  // Settings that point into this partial do not say which database is in use (0.42.1 and older)
  const named = pointsInto(partial, pointed) === false ? pointed : "";
  return [join(brain, "brain.pglite"), named].some((live) => !!live && existsSync(live) && isSameFile(database, live));
}

/**
 * Whether the check copy of a partial backup holds a database gbrain may have saved pages into: the settings in use
 * point into it, or it has a database without settings (0.42.1 and older pointed a linked brain there).
 * A real `brain` folder beside it means the brain was copied whole, not as a link: then it is an unfinished check copy.
 */
export function isStrayCheckCopy(partial: string, pointed: string, brain: string): boolean {
  const copy = join(partial, "verify", ".gbrain");
  // A link here is a check that was cut off: what it leads to is the real brain
  if (!isRealFolder(copy) || !existsSync(join(copy, "brain.pglite"))) return false;
  if (isLinkToDatabaseInUse(partial, join(copy, "brain.pglite"), pointed, brain)) return false;
  if (pointsInto(partial, pointed) !== false) return true;
  // A count cut off while copying: settings may be missing, but nothing was ever saved there
  if (basename(partial).startsWith(COUNT_PREFIX)) return false;
  return !existsSync(join(copy, "config.json")) && !isRealFolder(join(partial, BRAIN_PART));
}

/** The settings in use point into the folder or cannot be read, or it holds a stray database. */
function holdsBrainPages(ctx: Pick<Ctx, "gbrainHome" | "stateDir">, folder: string): boolean {
  const config = readJsonObject(brainConfigPath(ctx));
  if (config.state === "invalid" || awaitsMove(ctx, folder)) return true;
  const pointed = config.state === "ok" && typeof config.value.database_path === "string" ? config.value.database_path : "";
  return pointsInto(folder, pointed) !== false || isStrayCheckCopy(folder, pointed, brainDir(ctx));
}

/** Deletes `target` (the partial backup or something inside it) unless that backup folder holds pages. */
export function removeUnlessHoldingPages(ctx: Pick<Ctx, "gbrainHome" | "stateDir">, partial: string, target: string): void {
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
