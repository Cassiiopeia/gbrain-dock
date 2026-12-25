// Where brain backups live and what each says about itself: <state>/backups/brain-<time>/backup.json.
// A folder being written ends in ".partial" and is never listed.

import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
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
}

export const backupFolder = (ctx: Pick<Ctx, "stateDir">, name: string) => join(gbrainBackupRoot(ctx), name);

export function listBrainBackups(ctx: Pick<Ctx, "stateDir">): Backup[] {
  const root = gbrainBackupRoot(ctx);
  if (!existsSync(root)) return [];
  const names = readdirSync(root).filter((name) => name.startsWith(BACKUP_PREFIX) && !name.endsWith(PARTIAL_SUFFIX));
  return names
    .flatMap((name) => {
      try {
        return [{ name, ...(JSON.parse(readFileSync(join(root, name, INFO_FILE), "utf8")) as BackupInfo) }];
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

/** Folders left by a backup that was cut off. */
export function removePartialBackups(ctx: Pick<Ctx, "stateDir">): void {
  const root = gbrainBackupRoot(ctx);
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) if (name.startsWith(BACKUP_PREFIX) && name.endsWith(PARTIAL_SUFFIX)) rmSync(join(root, name), { recursive: true, force: true });
}
