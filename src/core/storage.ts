// Where gbrain-dock keeps things on the PC, their sizes, and the backup cleanup.
// Backups all live in <stateDir>\backups: gbrain snapshots taken before a gbrain update (the newest KEEP_BACKUPS stay)
// and per-run copies of AI tool files gbrain-dock changed (kept while a receipt still points at them).

import { existsSync, lstatSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { StorageLocation, StorageCleanup } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { m } from "./i18n.ts";
import { defaultDocsFolderPath } from "./docs-default.ts";
import { downloadDir } from "./download.ts";
import { hostPlatform } from "./platform.ts";
import { BACKUP_PREFIX } from "../backup/store.ts";
import { gbrainBackupRoot, KEEP_BACKUPS, listBackups, pruneBackups } from "./gbrain-backup.ts";
import { ollamaInstallDir, ollamaModelsDir } from "./ollama-install.ts";
import { listReceipts } from "../harness/receipts.ts";

/** Tool-file backups not referenced by any receipt are removed after this many days. */
export const UNREFERENCED_BACKUP_DAYS = 30;
/** A size walk stops counting after this many entries (Ollama models are a handful of large files; brains are not). */
export const SIZE_WALK_LIMIT = 200_000;

/** Total bytes under a path (files only, links not followed); null when it does not exist. */
export function pathBytes(path: string): number | null {
  if (!existsSync(path)) return null;
  let total = 0;
  let seen = 0;
  const stack = [path];
  while (stack.length && seen < SIZE_WALK_LIMIT) {
    const current = stack.pop()!;
    let info;
    try {
      info = lstatSync(current);
    } catch {
      // Vanished or locked while walking: not counted.
      continue;
    }
    seen++;
    if (info.isSymbolicLink()) continue;
    if (info.isFile()) total += info.size;
    else if (info.isDirectory()) {
      try {
        for (const name of readdirSync(current)) stack.push(join(current, name));
      } catch {
        // An unreadable folder counts as empty.
      }
    }
  }
  return total;
}

function ollamaDir(ctx: Ctx): string {
  return ctx.config.paths.ollama ? dirname(ctx.config.paths.ollama) : ollamaInstallDir(ctx);
}

/** Every place gbrain-dock puts things, in the order of the design table. */
export function storageLocations(ctx: Ctx, opts: { sizes?: boolean } = {}): StorageLocation[] {
  const rows: Omit<StorageLocation, "exists" | "bytes">[] = [
    { id: "program", label: m("storage.program"), path: ctx.installDir, onUninstall: "removed" },
    { id: "data", label: m("storage.data"), path: ctx.stateDir, onUninstall: "kept" },
    { id: "backups", label: m("storage.backups"), path: gbrainBackupRoot(ctx), onUninstall: "kept" },
    { id: "brain", label: m("storage.brain"), path: join(ctx.gbrainHome, ".gbrain"), onUninstall: "kept" },
    { id: "docs", label: m("storage.docs"), path: defaultDocsFolderPath(ctx), onUninstall: "kept" },
    { id: "ollama", label: m("storage.ollama"), path: ollamaDir(ctx), onUninstall: "kept" },
    { id: "ollama-models", label: m("storage.ollamaModels"), path: ollamaModelsDir(ctx), onUninstall: "kept" },
  ];
  return rows.map((row) => ({ ...row, exists: existsSync(row.path), bytes: opts.sizes === false ? null : pathBytes(row.path) }));
}

/** The folder of a location id, for "open folder"; null for an unknown id or a folder that does not exist. */
export function storageFolder(ctx: Ctx, id: string): string | null {
  const row = storageLocations(ctx, { sizes: false }).find((entry) => entry.id === id);
  return row?.exists ? row.path : null;
}

/** `child` is `parent` or inside it; case-sensitive off Windows, where a lowercase-and-backslash rewrite would match the wrong folder. */
function isInside(parent: string, child: string): boolean {
  return hostPlatform.contains(parent, child);
}

/**
 * Remove what the product no longer needs: gbrain snapshots beyond the newest KEEP_BACKUPS, tool-file backup runs
 * older than UNREFERENCED_BACKUP_DAYS that no receipt points at (remove restores from those), and download leftovers.
 */
export function cleanupBackups(ctx: Ctx): StorageCleanup {
  const removed: string[] = [];
  let freedBytes = 0;
  const drop = (path: string) => {
    freedBytes += pathBytes(path) ?? 0;
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    removed.push(path);
  };
  const snapshots = listBackups(ctx);
  for (const backup of snapshots.slice(KEEP_BACKUPS)) freedBytes += pathBytes(backup.dir) ?? 0;
  removed.push(...pruneBackups(ctx, KEEP_BACKUPS));

  const root = gbrainBackupRoot(ctx);
  const referenced = listReceipts(ctx.stateDir).flatMap((receipt) => [
    receipt.backupDir,
    ...Object.values(receipt.items ?? {}).map((item) => (item as { adopted?: { backup?: string } }).adopted?.backup ?? null),
  ]).filter((path): path is string => !!path);
  const cutoff = ctx.now().getTime() - UNREFERENCED_BACKUP_DAYS * 86_400_000;
  for (const name of existsSync(root) ? readdirSync(root) : []) {
    // Brain backups are the person's: they stay until deleted by hand
    if (name.startsWith("gbrain-") || name.startsWith(BACKUP_PREFIX)) continue;
    const dir = join(root, name);
    let modified: number;
    try {
      const info = statSync(dir);
      if (!info.isDirectory()) continue;
      modified = info.mtimeMs;
    } catch {
      // Vanished meanwhile.
      continue;
    }
    if (modified > cutoff || referenced.some((path) => isInside(dir, path))) continue;
    drop(dir);
  }
  const downloads = downloadDir(ctx);
  if (existsSync(downloads)) for (const name of readdirSync(downloads)) drop(join(downloads, name));
  return { removed, freedBytes };
}
