// Result cache of the folder scan: per folder its modification time and what the scan found in it, so a repeated
// scan only reads the folders that changed. Stored in the state folder; a different set of settings starts it over.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mkdir, rename, writeFile } from "node:fs/promises";
import type { Ctx } from "../core/context.ts";
import type { DiscoverConfig } from "../core/discover-defaults.ts";
import type { CachedDir, ScanCache } from "./doc-discover-types.ts";

const CACHE_VERSION = 1;
/** A cached folder older than this is read again: a changed file does not change its folder's time. */
export const CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_ENTRIES = 200_000;

export function cachePath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "docs-discover-cache.json");
}

/** Identity of the settings the cached results depend on. */
export function cacheSignature(config: DiscoverConfig): string {
  return JSON.stringify([config.extensions, config.excludeDirs, config.excludePaths, config.repoDocDirs, config.maxDepth]);
}

export interface PersistentCache extends ScanCache {
  size(): number;
  save(): Promise<void>;
}

export function loadCache(path: string, signature: string, now: () => number): PersistentCache {
  const entries = new Map<string, CachedDir>();
  if (existsSync(path)) {
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as { version?: number; signature?: string; dirs?: Record<string, CachedDir> };
      if (raw.version === CACHE_VERSION && raw.signature === signature && raw.dirs) {
        for (const [key, value] of Object.entries(raw.dirs)) if (now() - value.at < CACHE_MAX_AGE_MS) entries.set(key, value);
      }
    } catch {
      // A damaged or half-written cache is only a speed-up: the scan starts from nothing.
    }
  }
  return {
    get: (key) => entries.get(key),
    set(key, value) {
      if (entries.size < MAX_ENTRIES || entries.has(key)) entries.set(key, value);
    },
    size: () => entries.size,
    async save() {
      const temp = `${path}.tmp`;
      await mkdir(dirname(path), { recursive: true });
      await writeFile(temp, JSON.stringify({ version: CACHE_VERSION, signature, dirs: Object.fromEntries(entries) }));
      await rename(temp, path);
    },
  };
}
