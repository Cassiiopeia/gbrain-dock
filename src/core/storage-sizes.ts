// Folder sizes of the storage view without blocking gbrain-dock serve: measured in the background with async file calls and
// kept for a short time, so GET /storage answers at once (sizes still being measured are reported as pending).

import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Ctx } from "./context.ts";
import type { StorageLocation } from "./contract.ts";
import { SIZE_WALK_LIMIT, storageLocations } from "./storage.ts";

/** How long a measured size is served before the next request starts a new measurement. */
export const STORAGE_SIZE_TTL_MS = 60_000;
/** Files stat-ed at once inside one folder. */
const STAT_BATCH = 64;

export interface SizeWalkOptions {
  /** true: a path that is there but cannot be read throws instead of counting as missing or empty. */
  isStrict?: boolean;
  /** Asked between folders; true ends the walk with an error. */
  shouldStop?: () => boolean;
}

const isMissing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

/** Total bytes under a path (files only, links not followed); null when it does not exist. Yields to the event loop between folders. */
export async function pathBytesAsync(path: string, opts: SizeWalkOptions = {}): Promise<number | null> {
  try {
    await lstat(path);
  } catch (error) {
    // Missing: no size. A strict walk reports anything else.
    if (opts.isStrict && !isMissing(error)) throw error;
    return null;
  }
  let total = 0;
  let seen = 0;
  const stack = [path];
  while (stack.length && seen < SIZE_WALK_LIMIT) {
    if (opts.shouldStop?.()) throw new Error("size walk stopped");
    const current = stack.pop()!;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (error) {
      // A strict walk reports an unreadable root.
      if (opts.isStrict && current === path && !isMissing(error)) throw error;
      // A file, or an unreadable folder: counted as empty here (a file at the root is measured below).
      if (current === path) {
        try {
          const info = await lstat(current);
          if (info.isFile()) total += info.size;
        } catch {
          // Vanished while measuring.
        }
      }
      continue;
    }
    seen += entries.length;
    const files: string[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) stack.push(join(current, entry.name));
      else if (entry.isFile()) files.push(join(current, entry.name));
    }
    for (let i = 0; i < files.length; i += STAT_BATCH) {
      const sizes = await Promise.all(files.slice(i, i + STAT_BATCH).map((file) => lstat(file).then((info) => info.size, () => 0)));
      for (const size of sizes) total += size;
    }
  }
  return total;
}

export interface StorageSizes {
  /** The locations with the sizes measured so far; starts a measurement when none is fresh. Never waits for one. */
  snapshot(ctx: Ctx): StorageLocation[];
  /** Forget the measured sizes (after a cleanup); the next snapshot measures again. */
  invalidate(): void;
  /** Resolves when the running measurement ends (tests and shutdown). */
  settled(): Promise<void>;
}

export function createStorageSizes(opts: { ttlMs?: number; now?: () => number } = {}): StorageSizes {
  const ttl = opts.ttlMs ?? STORAGE_SIZE_TTL_MS;
  const now = opts.now ?? Date.now;
  let sizes = new Map<string, number | null>();
  let measuredAt = Number.NEGATIVE_INFINITY;
  let running: Promise<void> | null = null;
  // Bumped by invalidate(): a measurement that started before it must not store its (outdated) sizes.
  let epoch = 0;

  function measure(rows: StorageLocation[]): Promise<void> {
    const started = epoch;
    const job = (async () => {
      const entries = await Promise.all(rows.filter((row) => row.exists).map(async (row) => [`${row.id}\n${row.path}`, await pathBytesAsync(row.path)] as const));
      if (started !== epoch) return;
      sizes = new Map(entries);
      measuredAt = now();
    })().finally(() => {
      if (running === job) running = null;
    });
    return job;
  }

  return {
    snapshot(ctx) {
      const rows = storageLocations(ctx, { sizes: false });
      const measured = measuredAt > Number.NEGATIVE_INFINITY;
      if (!running && (!measured || now() - measuredAt > ttl)) running = measure(rows);
      return rows.map((row) => {
        const key = `${row.id}\n${row.path}`;
        const known = sizes.has(key);
        return { ...row, bytes: known ? (sizes.get(key) ?? null) : null, sizePending: row.exists && !known };
      });
    },
    invalidate() {
      epoch++;
      running = null;
      sizes = new Map();
      measuredAt = Number.NEGATIVE_INFINITY;
    },
    settled: () => running ?? Promise.resolve(),
  };
}
