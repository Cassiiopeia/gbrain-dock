// The copy kept before gbrain-dock's own data is deleted: settings and tool-connection records, and the brain when it goes too.
// Size and free disk space are checked first; with too little room nothing is deleted.

import { m } from "../core/i18n.ts";
import { damagedDatabaseFolders } from "../database/kept-copies.ts";
import { SESSION_COPY_DIRECTORY } from "../maintenance/session-copies.ts";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, statfsSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { listAsideFolders } from "../database/aside-folder.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { stamp } from "../core/fsutil.ts";
import { pathBytesAsync } from "../core/storage-sizes.ts";
import type { SizeOf, SizeReading } from "../core/size-meter.ts";

/** State folder entries that are not worth a backup: logs, run files, metrics, the gbrain snapshots (which have their own folder) and removed conversation text. */
const SKIPPED_STATE_ENTRIES: ReadonlySet<string> = new Set(["logs", "run", "backups", "metrics.jsonl", SESSION_COPY_DIRECTORY]);

/** Room kept free on top of the copy: 10 percent and 64 MB. */
const BACKUP_SPACE_MARGIN_RATIO = 0.1;
const BACKUP_SPACE_MARGIN_BYTES = 64 * 1024 * 1024;

export interface BackupSource {
  label: "settings" | "brain" | "brain-copy" | "set-aside" | "database";
  from: string;
  /** Entries of `from` to copy; null copies the whole folder. */
  only: string[] | null;
  bytes: number;
}

export interface BackupPlan {
  /** Folder in the home folder the copy goes to. */
  dir: string;
  sources: BackupSource[];
  /** Bytes the copy takes (without margin). */
  bytes: number;
  /** Free bytes the copy asks for (copy plus margin): the number a refusal names. */
  neededBytes: number;
  /** Free bytes on the disk that holds the backup; null when the system does not tell. */
  freeBytes: number | null;
  /** True when something is deleted that is worth a copy. */
  isNeeded: boolean;
  /** False when the copy plus margin does not fit; the uninstall then stops before deleting. */
  isEnoughSpace: boolean;
  /** Screen only: the size is still being measured, or could not be measured. */
  isSizePending?: true;
  isSizeFailed?: true;
}

export function backupDirFor(ctx: Pick<Ctx, "home" | "now">): string {
  return join(ctx.home, `gbrain-dock-uninstall-backup-${stamp(ctx.now())}`);
}

/** Free bytes on the disk holding `path` (the nearest folder that exists); null when unreadable. */
export function freeBytesAt(path: string): number | null {
  let probe = path;
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe);
  try {
    const diskStats = statfsSync(probe);
    return Number(diskStats.bavail) * Number(diskStats.bsize);
  } catch {
    return null;
  }
}

export const neededBackupBytes = (bytes: number): number => Math.ceil(bytes + Math.max(bytes * BACKUP_SPACE_MARGIN_RATIO, BACKUP_SPACE_MARGIN_BYTES));

export function isBackupSpaceEnough(bytes: number, freeBytes: number | null): boolean {
  return freeBytes === null || neededBackupBytes(bytes) <= freeBytes;
}

const sumOf = (readings: SizeReading[]) => readings.reduce<number>((total, reading) => total + (reading.bytes ?? 0), 0);

/** What would be copied and whether it fits; nothing is written. */
export async function planBackup(ctx: Ctx, wants: { settings: boolean; brainDirs: string[]; databaseDir?: string | null }, deps: { freeBytes?: (path: string) => number | null; sizeOf?: SizeOf } = {}): Promise<BackupPlan> {
  const sizeOf: SizeOf = deps.sizeOf ?? (async (path) => ({ bytes: await pathBytesAsync(path) }));
  const readings: SizeReading[] = [];
  const sumBytes = async (paths: string[]) => {
    const measured = await Promise.all(paths.map(sizeOf));
    readings.push(...measured);
    return sumOf(measured);
  };
  const dir = backupDirFor(ctx);
  const sources: BackupSource[] = [];
  if (wants.settings && existsSync(ctx.stateDir)) {
    // A brain kept in the state folder is not settings: it is copied as a brain, and only when it goes
    const brainHome = dockBrainHome(ctx);
    const only = readdirSync(ctx.stateDir).filter((name) => !SKIPPED_STATE_ENTRIES.has(name) && join(ctx.stateDir, name) !== brainHome);
    sources.push({ label: "settings", from: ctx.stateDir, only, bytes: await sumBytes(only.map((name) => join(ctx.stateDir, name))) });
  }
  const asides = new Set([...listAsideFolders(join(ctx.gbrainHome, ".gbrain")), ...damagedDatabaseFolders(ctx)].map((folder) => folder.path));
  for (const [index, brainDir] of wants.brainDirs.filter((dir) => existsSync(dir)).entries()) {
    sources.push({ label: asides.has(brainDir) ? "set-aside" : index === 0 ? "brain" : "brain-copy", from: brainDir, only: null, bytes: await sumBytes([brainDir]) });
  }
  // Not copied as files: uninstall dumps it (its size on disk is the room asked for)
  if (wants.databaseDir) sources.push({ label: "database", from: wants.databaseDir, only: [], bytes: await sumBytes([wants.databaseDir]) });
  const bytes = sources.reduce((total, source) => total + source.bytes, 0);
  const freeBytes = (deps.freeBytes ?? freeBytesAt)(dir);
  const isSizePending = readings.some((reading) => reading.isPending);
  const isSizeFailed = !isSizePending && readings.some((reading) => reading.isFailed);
  return { dir, sources, bytes, neededBytes: neededBackupBytes(bytes), freeBytes, isNeeded: sources.length > 0, isEnoughSpace: isBackupSpaceEnough(bytes, freeBytes), ...(isSizePending && { isSizePending: true as const }), ...(isSizeFailed && { isSizeFailed: true as const }) };
}

// Sockets cannot be copied, and Windows refuses even lstat on the live PGlite one: left out by name, wherever
// they are (brain.pglite, the copies moves leave, run/)
const copyOptions = { recursive: true, filter: (src: string) => !src.endsWith(".sock") };

/** Every file of `from` is in `to` with the same size; throws otherwise, so that nothing is deleted. */
export function assertCopied(from: string, to: string): void {
  for (const name of readdirSync(from)) {
    if (!copyOptions.filter(name)) continue;
    const source = join(from, name);
    const copy = join(to, name);
    const sourceStat = lstatSync(source);
    if (sourceStat.isDirectory()) assertCopied(source, copy);
    else if (sourceStat.isFile() && (!existsSync(copy) || statSync(copy).size !== sourceStat.size)) throw new DockError("internal", m("rare.copyIncomplete", { file: copy }));
  }
}

/** Copies every source into the backup folder (readable by the user only). */
export function runBackup(plan: BackupPlan, at: (path: string) => string = (path) => path): void {
  mkdirSync(plan.dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(plan.dir, 0o700);
  } catch {
    // Windows has no mode bits; the folder is under the user's profile.
  }
  for (const source of plan.sources) {
    // Set-aside folders share a label: each keeps its own name
    const target = join(plan.dir, source.label === "set-aside" ? basename(source.from) : source.label);
    // a linked brain folder: what it points at is copied, not the link
    const from = at(source.from);
    if (source.only === null) cpSync(realpathSync(from), target, copyOptions);
    else for (const name of source.only) cpSync(at(join(source.from, name)), join(target, name), copyOptions);
    // A brain is deleted on the strength of this copy
    if (source.only === null) assertCopied(from, target);
  }
}
