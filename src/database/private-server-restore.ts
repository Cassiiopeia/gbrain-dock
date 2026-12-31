// Restoring onto Dock's own database when its data folder is damaged: everything is built and counted beside
// what is in use, and only then switched.

import { rmSync } from "node:fs";
import { join } from "node:path";
import { brainDir } from "../core/brain.ts";
import { brainFolderToReplace } from "../core/linked-brain.ts";
import { planReplacedFolder } from "../core/brain-restore.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { detectIndent, readJsonObject, readText, writeJsonAtomic } from "../core/fsutil.ts";
import { isBrainMadeByDock, recordSetAside } from "../uninstall/manifest.ts";
import { copyBrainFolder } from "../core/gbrain-backup.ts";
import { writePendingRestore, type PendingRestore } from "../core/pending-restore.ts";
import { assertSameCounts } from "../backup/create.ts";
import { restoreDatabase, tableCounts } from "../backup/postgres.ts";
import { findPostgresTools } from "../backup/postgres-tools.ts";
import { backupFolder, BRAIN_PART, DUMP_PART, type Backup } from "../backup/store.ts";
import { findFreePort } from "../serve/ports.ts";
import { passwordlessUrl } from "./address.ts";
import { openByUrl } from "./checks.ts";
import { readDatabaseUrl } from "./kept-copies.ts";
import { serverLayout, type ServerLayout } from "./private-server-layout.ts";
import { createCluster, SERVER_USER, startProcess, stopProcess } from "./private-server-process.ts";
import { POSTGRES } from "./private-server-release.ts";
import { isDamagedDatabase, switchFolders } from "./private-server-swap.ts";
import { exclusive, isOwnServerUrl, privateServerPassword, startPrivateServer } from "./private-server.ts";

/** Where the search for a spare port starts, away from the port the brain's own server uses. */
const SIDE_PORT = 55500;

/** True only for Dock's own server with a damaged data folder. Any other reason it will not start is passed on. */
export async function isOwnDatabaseDamaged(ctx: Ctx, databaseUrl: string): Promise<boolean> {
  if (!isOwnServerUrl(ctx, databaseUrl)) return false;
  try {
    await startPrivateServer(ctx);
    return false;
  } catch (error) {
    // only damage may lead to a new data folder
    if (!isDamagedDatabase(errorMessage(error))) throw error;
    return true;
  }
}

/** The dump goes into a second server on a spare port, under the database name the brain already uses. */
async function buildDatabase(ctx: Ctx, side: ServerLayout, backup: Backup, databaseName: string): Promise<void> {
  const password = await privateServerPassword(ctx);
  await createCluster(ctx, side, password);
  const port = await findFreePort(SIDE_PORT, [ctx.config.port, ctx.config.uiPort]);
  if (port === null) throw new Error("no free port for the restore");
  await startProcess(ctx, side, port);
  try {
    const urlOf = (database: string) => passwordlessUrl({ host: "127.0.0.1", port, database, user: SERVER_USER, tls: "off" });
    const server = openByUrl(urlOf("postgres"), password);
    try {
      await server.unsafe(`CREATE DATABASE "${databaseName.replaceAll('"', '""')}"`);
    } finally {
      await server.close();
    }
    const database = openByUrl(urlOf(databaseName), password);
    try {
      await database.unsafe("CREATE EXTENSION IF NOT EXISTS vector");
    } finally {
      await database.close();
    }
    const tools = await findPostgresTools(Number(POSTGRES.major), ctx.env, [side.bin]);
    const listFile = join(ctx.stateDir, "run", "restore-list");
    await restoreDatabase(ctx, tools, urlOf(databaseName), password, join(backupFolder(ctx, backup.name), DUMP_PART), listFile);
    assertSameCounts(backup.counts, await tableCounts(urlOf(databaseName), password));
  } finally {
    await stopProcess(ctx, side);
  }
}

/** The backup's brain folder, copied beside the one in use and pointed at the address that one has. */
function buildBrainFolder(ctx: Ctx, backup: Backup, stage: string, databaseUrl: string): void {
  const from = join(backupFolder(ctx, backup.name), BRAIN_PART);
  copyBrainFolder(from, stage);
  const configPath = join(stage, "config.json");
  const config = readJsonObject(configPath);
  if (config.state !== "ok") throw new Error("the backup's brain settings could not be read");
  writeJsonAtomic(configPath, { ...config.value, database_url: databaseUrl }, { indent: detectIndent(readText(configPath)) });
}

/**
 * Returns where the brain folder in use went. A failure before the switch leaves everything as it was; `owed` is
 * written into the staged brain folder, so what is left to do is on disk from the moment of the switch.
 */
export async function restoreBesideAndSwitch(ctx: Ctx, backup: Backup, databaseUrl: string, owed: Pick<PendingRestore, "isConfigDamaged" | "isGivingUpUpdateRecovery">): Promise<string> {
  const layout = serverLayout(ctx);
  const brain = brainFolderToReplace(ctx).folder;
  const side: ServerLayout = { ...layout, data: `${layout.data}.restoring`, log: join(layout.dataRoot, "restore-server.log") };
  const brainStage = `${brain}.restoring`;
  const databaseName = readDatabaseUrl(databaseUrl)?.database;
  if (!databaseName) throw new Error("the brain's database address could not be read");
  const clearStaging = () => [side.data, brainStage].forEach((path) => rmSync(path, { recursive: true, force: true }));
  return exclusive(layout, async () => {
    clearStaging(); // left by a restore that was cut off before its switch
    const aside = planReplacedFolder(ctx, brain);
    try {
      await buildDatabase(ctx, side, backup, databaseName);
      buildBrainFolder(ctx, backup, brainStage, databaseUrl);
      writePendingRestore(brainStage, { backup, setAside: aside, ...owed });
    } catch (error) {
      // nothing in use was touched: only the staging goes
      clearStaging();
      throw error;
    }
    const kept = `${layout.dataRoot}-broken-${Date.now()}`;
    // Whose brain the folder holds, asked and written before it moves, as any restore does
    recordSetAside(ctx, brain, aside, isBrainMadeByDock(ctx, brain));
    switchFolders(ctx, { data: layout.data, dataStage: side.data, dataKept: kept, brain, brainStage, brainAside: aside });
    return aside;
  });
}
