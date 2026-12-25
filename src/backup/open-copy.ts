// A brain copy is read through a throwaway copy of it: opening changes files, and the copy itself must stay as it is.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { inspectBrain } from "../core/brain.ts";
import { stamp } from "../core/fsutil.ts";
import { copyBrainFolder, gbrainBackupRoot } from "../core/gbrain-backup.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { brainCounts } from "../database/move-back.ts";
import { keepingBrainSettings } from "./brain-settings-guard.ts";
import { BACKUP_PREFIX, PARTIAL_SUFFIX, removeUnlessHoldingPages } from "./store.ts";

/** Runs `work` on a copy of `source` placed in `partial`/verify, then removes that copy. */
export async function withOpenedCopy<Result>(ctx: Ctx, source: string, partial: string, work: (copyCtx: Ctx) => Promise<Result>): Promise<Result> {
  const home = join(partial, "verify");
  const folder = join(home, ".gbrain");
  copyBrainFolder(source, folder, () => true);
  const configPath = join(folder, "config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8")) as Record<string, unknown>;
  // A new file in the copy, never written through a link to the settings in use
  rmSync(configPath);
  writeFileSync(configPath, JSON.stringify({ ...config, database_path: join(folder, "brain.pglite") }), { mode: 0o600 });
  const run = () => work({ ...ctx, gbrainHome: home });
  try {
    // With no readable settings in use there is nothing to guard
    return await (inspectBrain(ctx).configFile.state === "ok" ? keepingBrainSettings(ctx, run) : run());
  } finally {
    removeUnlessHoldingPages(ctx, partial, home);
  }
}

/** Pages a brain copy holds; null when it cannot be counted (the restore's own checks then decide). */
export async function countCopyPages(ctx: Ctx, source: string, runnerFor: (ctx: Ctx) => GbrainRunner): Promise<number | null> {
  const partial = join(gbrainBackupRoot(ctx), `${BACKUP_PREFIX}count-${stamp(ctx.now())}${PARTIAL_SUFFIX}`);
  mkdirSync(partial, { recursive: true, mode: 0o700 });
  try {
    return await withOpenedCopy(ctx, source, partial, async (copyCtx) => (await brainCounts(runnerFor(copyCtx))).pages);
  } catch {
    return null;
  } finally {
    removeUnlessHoldingPages(ctx, partial, partial);
  }
}

/** Pages of the brain now in place; null when they cannot be counted. */
export async function countPagesInPlace(gbrain: GbrainRunner): Promise<number | null> {
  try {
    return (await brainCounts(gbrain)).pages;
  } catch {
    return null;
  }
}
