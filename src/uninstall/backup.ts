// The copy kept before gbrain-dock's own data is deleted: settings and tool-connection records, and the brain when it goes too.
// Size and free disk space are checked first; with too little room nothing is deleted.

import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, statfsSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import type { Ctx } from "../core/context.ts";
import { stamp } from "../core/fsutil.ts";
import { pathBytesAsync } from "../core/storage-sizes.ts";

/** State folder entries that are not worth a backup: logs, run files, metrics and the gbrain snapshots (which have their own folder). */
const SKIPPED_STATE_ENTRIES: ReadonlySet<string> = new Set(["logs", "run", "backups", "metrics.jsonl"]);

/** Room kept free on top of the copy: 10 percent and 64 MB. */
const BACKUP_SPACE_MARGIN_RATIO = 0.1;
const BACKUP_SPACE_MARGIN_BYTES = 64 * 1024 * 1024;

export interface BackupSource {
  label: "settings" | "brain";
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
  /** Free bytes on the disk that holds the backup; null when the system does not tell. */
  freeBytes: number | null;
  /** True when something is deleted that is worth a copy. */
  isNeeded: boolean;
  /** False when the copy plus margin does not fit; the uninstall then stops before deleting. */
  isEnoughSpace: boolean;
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

export function isBackupSpaceEnough(bytes: number, freeBytes: number | null): boolean {
  return freeBytes === null || bytes + Math.max(bytes * BACKUP_SPACE_MARGIN_RATIO, BACKUP_SPACE_MARGIN_BYTES) <= freeBytes;
}

async function sumBytes(paths: string[]): Promise<number> {
  const sizes = await Promise.all(paths.map((path) => pathBytesAsync(path)));
  return sizes.reduce<number>((total, size) => total + (size ?? 0), 0);
}

/** What would be copied and whether it fits; nothing is written. */
export async function planBackup(ctx: Ctx, wants: { settings: boolean; brainDir: string | null }, deps: { freeBytes?: (path: string) => number | null } = {}): Promise<BackupPlan> {
  const dir = backupDirFor(ctx);
  const sources: BackupSource[] = [];
  if (wants.settings && existsSync(ctx.stateDir)) {
    const only = readdirSync(ctx.stateDir).filter((name) => !SKIPPED_STATE_ENTRIES.has(name));
    sources.push({ label: "settings", from: ctx.stateDir, only, bytes: await sumBytes(only.map((name) => join(ctx.stateDir, name))) });
  }
  if (wants.brainDir && existsSync(wants.brainDir)) sources.push({ label: "brain", from: wants.brainDir, only: null, bytes: await sumBytes([wants.brainDir]) });
  const bytes = sources.reduce((total, source) => total + source.bytes, 0);
  const freeBytes = (deps.freeBytes ?? freeBytesAt)(dir);
  return { dir, sources, bytes, freeBytes, isNeeded: sources.length > 0, isEnoughSpace: isBackupSpaceEnough(bytes, freeBytes) };
}

// Windows refuses even lstat on the live PGlite endpoint. Filter it before cpSync probes it.
const ipcSuffixes = [".gbrain-persistence.sock", ".gbrain-resolve.sock"].map((name) => sep + join("brain.pglite", name));
const copyOptions = { recursive: true, filter: (src: string) => !ipcSuffixes.some((suffix) => src.endsWith(suffix)) };

/** Copies every source into the backup folder (readable by the user only). */
export function runBackup(plan: BackupPlan): void {
  mkdirSync(plan.dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(plan.dir, 0o700);
  } catch {
    // Windows has no mode bits; the folder is under the user's profile.
  }
  for (const source of plan.sources) {
    const target = join(plan.dir, source.label);
    if (source.only === null) cpSync(source.from, target, copyOptions);
    else for (const name of source.only) cpSync(join(source.from, name), join(target, name), copyOptions);
  }
}
