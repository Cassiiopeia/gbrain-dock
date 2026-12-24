// A restore needs a server that answers: Dock's own one that cannot start gets a new data folder first.

import { existsSync, renameSync } from "node:fs";
import { brainConfigPath } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { readText, writeJsonAtomic, writeTextAtomic } from "../core/fsutil.ts";
import { serverLayout } from "./private-server-layout.ts";
import { exclusive, isOwnServerUrl, setUpPrivateServer, startPrivateServer, stopPrivateServer } from "./private-server.ts";

export interface RebuiltServer {
  /** Where the broken data folder is now. */
  kept: string;
  /** Puts the broken folder and the brain's address back, for a restore that then failed. */
  undo: () => Promise<void>;
}

/**
 * Dock's own server: start it, else set it up again with an empty data folder. null when nothing was set aside.
 * The broken folder is renamed beside the database root (never deleted), so an uninstall does not take it either.
 */
export async function rebuildBrokenServer(ctx: Ctx, databaseUrl: string): Promise<RebuiltServer | null> {
  if (!isOwnServerUrl(ctx, databaseUrl)) return null;
  try {
    await startPrivateServer(ctx);
    return null;
  } catch {
    // the set-up below is the way on; it says its own reason when it fails too
  }
  const layout = serverLayout(ctx);
  const stamp = Date.now();
  const kept = `${layout.dataRoot}-broken-${stamp}`;
  const configPath = brainConfigPath(ctx);
  const configBefore = readText(configPath);
  await stopPrivateServer(ctx);
  const hasData = await exclusive(layout, async () => {
    if (!existsSync(layout.data)) return false;
    renameSync(layout.data, kept);
    return true;
  });
  const undo = async () => {
    await stopPrivateServer(ctx);
    await exclusive(layout, async () => {
      renameSync(layout.data, `${layout.dataRoot}-empty-${stamp}`);
      renameSync(kept, layout.data);
    });
    if (configBefore !== null) writeTextAtomic(configPath, configBefore);
  };
  // The new server has only its own database: the brain's address points there until the restore moves it
  const { url } = await setUpPrivateServer(ctx);
  writeJsonAtomic(configPath, { ...JSON.parse(configBefore ?? "{}"), database_url: url });
  return hasData ? { kept, undo } : null;
}
