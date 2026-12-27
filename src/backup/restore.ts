// "Restore" never overwrites: the brain in use is set aside, the backup takes its place, a PostgreSQL dump goes
// into an empty database. A failure or a cut-off puts the old folder back (the journal of the move back).
// A damaged database of Dock's own is built beside and switched instead (database/private-server-restore.ts).

import { databaseServerNamedBy, missingDatabaseFile } from "../core/brain-database.ts";
import { copyEnv } from "../core/database-address.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { cpSync, existsSync, renameSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import { planReplacedFolder, restoreBrain } from "../core/brain-restore.ts";
import { inspectBrain } from "../core/brain.ts";
import { brainFolderToReplace, linkedBrainMessage } from "../core/linked-brain.ts";
import type { Ctx } from "../core/context.ts";
import { databasePassword } from "../core/database-secret.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { stamp } from "../core/fsutil.ts";
import { MIGRATE_ARGS } from "../core/gbrain-install.ts";
import { connectMovedBrain, type ConnectionSteps } from "../database/move-back-connection.ts";
import { hasUnfinishedMoveBack, markSwitched, recoverMoveBack, writeJournal } from "../database/move-back-journal.ts";
import { readFolderMarks, restoreFolderMarks } from "../database/move-back-sources.ts";
import { noteDatabase } from "../database/kept-copies.ts";
import { createFreshDatabase } from "../database/new-database.ts";
import { currentServerUrl, ownServerToolFolders, startPrivateServer } from "../database/private-server.ts";
import { assertSameCounts, type BackupDeps, compareGbrainVersions, flatCounts, gbrainVersion, readBrainConfig } from "./create.ts";
import { isEmptyDatabase, missingSetup, parsedUrl, restoreDatabase, serverMajor, tableCounts } from "./postgres.ts";
import { rebindAfterRestore } from "../core/gbrain-restore.ts";
import { isOwnDatabaseDamaged, restoreBesideAndSwitch } from "../database/private-server-restore.ts";
import { finishSwap } from "../database/private-server-swap.ts";
import { findPostgresTools } from "./postgres-tools.ts";
import { BackupRefusal } from "./refusal.ts";
import { backupFolder, BRAIN_PART, DUMP_PART, listBrainBackups, type Backup, STORAGE_PART } from "./store.ts";
import { giveUpUpdateRecovery } from "../core/gbrain-update.ts";
import { heldRecoveryReason } from "../core/gbrain-update-marker.ts";

const MIGRATE_TIMEOUT_MS = 30 * 60 * 1000;

export interface RestoreRequest {
  name: string;
  /** PostgreSQL: an empty database the person made; without it Dock makes one. */
  database?: string;
  /** The person chose this backup over an interrupted update that still waits to be undone: that journal goes. */
  isGivingUpUpdateRecovery?: boolean;
}

/** The new database holding the dump, counted; the current one is not touched. `configFolder` names the server to use. */
async function restoreIntoDatabase(ctx: Ctx, deps: BackupDeps, backup: Backup, request: RestoreRequest, configFolder: string): Promise<string> {
  const settingsUrl = readBrainConfig(configFolder).database_url;
  if (!settingsUrl) throw new DockError("bad_request", m("rare.restoreNeedsAddress", { file: join(configFolder, "config.json") }));
  const currentUrl = currentServerUrl(ctx, settingsUrl);
  const password = databasePassword(ctx) ?? "";
  const major = await serverMajor(currentUrl, password);
  const tools = await (deps.tools ?? (async (needed) => findPostgresTools(needed, ctx.env, ownServerToolFolders(ctx, currentUrl))))(major);
  const current = parsedUrl(currentUrl);
  let database = request.database;
  if (!database) {
    const mode = current.url.searchParams.get("sslmode");
    const made = await createFreshDatabase({ host: current.host, port: Number(current.port), database: current.database, user: current.user, tls: mode === "require" || mode === "verify-full" ? mode : "off" }, password, ctx.now());
    if (!made.isCreated) {
      // The administrator does both at once: make it, then set it up inside it
      const inside = new URL(current.url.href);
      const setup = await missingSetup(inside.href, password);
      throw new BackupRefusal("needsDatabase", "this user may not create a database", { database: made.database, sql: [made.sql, setup && `\\connect ${made.database}`, setup].filter(Boolean).join("\n") });
    }
    database = made.database;
  }
  const target = new URL(current.url.href);
  target.pathname = `/${encodeURIComponent(database)}`;
  if (!(await isEmptyDatabase(target.href, password))) throw new BackupRefusal("notEmpty", `the database ${database} already holds data; nothing was changed`, { database });
  noteDatabase(ctx, target.href);
  const setup = await missingSetup(target.href, password);
  if (setup) throw new BackupRefusal("needsDatabase", `the database ${database} needs an administrator once`, { database, sql: setup });
  const folder = backupFolder(ctx, backup.name);
  await restoreDatabase(ctx, tools, target.href, password, join(folder, DUMP_PART), join(ctx.stateDir, "run", "restore-list"));
  assertSameCounts(backup.counts, await tableCounts(target.href, password));
  return target.href;
}

/** Renamed, not deleted: the person can still look at it, and nothing reads it as a config again. Null when it cannot be. */
function keepDamagedConfig(ctx: Ctx, deps: BackupDeps, setAside: string): string | null {
  const renamed = join(setAside, `config.json.damaged-${stamp(ctx.now())}`);
  try {
    renameSync(join(setAside, "config.json"), renamed);
    return renamed;
  } catch (error) {
    // The restore itself is done: the damaged file stays under its old name in the set-aside folder
    deps.record?.note("damaged config not renamed", { reason: errorMessage(error) });
    return null;
  }
}

/** Dock's own database is damaged: built beside and switched, then the same finishing steps as any restore. */
async function restoreOverDamaged(ctx: Ctx, deps: BackupDeps, backup: Backup, url: string, connection: ConnectionSteps, isConfigDamaged: boolean): Promise<{ setAside: string; keptDamagedConfig: string | null }> {
  const setAside = await restoreBesideAndSwitch(ctx, backup, currentServerUrl(ctx, url));
  deps.record?.note("switched", { setAside });
  await startPrivateServer(ctx);
  const runner = deps.runner(ctx);
  const current = readFolderMarks(backup.outsideFolders.filter((path) => existsSync(path)));
  const paths = new Set(current.map((mark) => mark.path));
  restoreFolderMarks(backup.marks.filter((mark) => paths.has(mark.path)));
  if (backup.storagePath) cpSync(join(backupFolder(ctx, backup.name), STORAGE_PART), backup.storagePath, { recursive: true, force: false });
  await rebindAfterRestore(runner);
  const installed = await gbrainVersion(runner);
  if (compareGbrainVersions(installed, backup.gbrainVersion) > 0 && (await runner.run(MIGRATE_ARGS, { timeoutMs: MIGRATE_TIMEOUT_MS })).exitCode !== 0) {
    throw new DockError("gbrain_migrate_failed", m("rare.upgradeFailed"));
  }
  const keptDamagedConfig = isConfigDamaged ? keepDamagedConfig(ctx, deps, setAside) : null;
  deps.record?.step("connect");
  await connectMovedBrain(ctx, connection);
  return { setAside, keptDamagedConfig };
}

/** Whether the drive or mounted volume of a path is connected; the folder itself may be gone and is then made again. */
const isDriveThere = (path: string) => existsSync(/^\/Volumes\/[^/]+/.exec(resolve(path))?.[0] ?? parse(resolve(path)).root);

export async function restoreBackup(ctx: Ctx, deps: BackupDeps, request: RestoreRequest, connection: ConnectionSteps): Promise<{ setAside: string | null; keptDamagedConfig: string | null }> {
  const backup = listBrainBackups(ctx).find((known) => known.name === request.name);
  if (!backup) throw new BackupRefusal("incomplete", "this backup is not there or was not finished");
  if (backup.hasNoBrain) throw new BackupRefusal("noContent", "this backup holds only a link to the brain folder, not a copy of it");
  const installed = await gbrainVersion(deps.runner(ctx));
  if (compareGbrainVersions(backup.gbrainVersion, installed) > 0) {
    throw new BackupRefusal("olderGbrain", `this backup was made with gbrain ${backup.gbrainVersion}; the installed ${installed} is older`, { backup: backup.gbrainVersion, installed });
  }
  // The next start would put the backup from before the update over the one restored here
  const waiting = request.isGivingUpUpdateRecovery ? null : heldRecoveryReason(ctx);
  if (waiting) throw new BackupRefusal("updateRecoveryWaiting", `${waiting}; restoring a backup instead gives that recovery up`);
  // Undone first: the checks below would read a half-made brain
  if (hasUnfinishedMoveBack(ctx)) await deps.runJob("undo an unfinished restore or move", () => recoverMoveBack(ctx));
  // A linked brain is restored where it really is; when that cannot be done nothing is changed
  const replaced = brainFolderToReplace(ctx);
  if (replaced.problem) {
    const reason = replaced.problem === "missing" ? "linkedBrainMissing" : "linkedBrainNotWritable";
    throw new BackupRefusal(reason, linkedBrainMessage(replaced.link, replaced.problem, replaced.target), { target: replaced.target });
  }
  // A damaged config.json of the brain in use has nothing to carry over: the backup's settings apply
  const current = inspectBrain(ctx);
  const isConfigDamaged = current.configFile.state === "invalid";
  if (backup.engine === "postgres" && !isConfigDamaged && current.engine !== "postgres") throw new BackupRefusal("notOnPostgres", "move the brain to PostgreSQL first, then restore this backup");

  const brain = replaced.folder;
  const folder = backupFolder(ctx, backup.name);
  if (!existsSync(join(folder, BRAIN_PART, "config.json"))) throw new DockError("internal", m("rare.noBrainFolder"));
  const missing = backup.engine === "pglite" ? missingDatabaseFile(join(folder, BRAIN_PART)) : null;
  if (missing) throw new BackupRefusal("incomplete", m("brain.restore.databaseIncomplete", { from: join(folder, BRAIN_PART), missing }));
  // Damaged settings of the brain in use are replaced by these, so these must be readable
  const settings = join(folder, BRAIN_PART, "config.json");
  if (readJsonObject(settings).state === "invalid") throw new BackupRefusal("settingsUnreadable", m("brain.copy.settingsUnreadable", { file: settings }), { file: settings });
  // Asked before the brain in use is set aside: gbrain would count the server's pages, not the restored folder's
  const where = backup.engine === "pglite" ? databaseServerNamedBy(join(folder, BRAIN_PART), copyEnv(ctx.gbrainHome, ctx.stateDir, ctx.env)) : null;
  if (where) throw new BackupRefusal("databaseAddress", m("brain.copy.databaseAddress", { from: join(folder, BRAIN_PART), where }), { where });
  // Asked before the brain in use is set aside: the attachments could not be put back afterwards
  if (backup.storagePath && !isDriveThere(backup.storagePath)) throw new BackupRefusal("storageUnreachable", `the attachment folder ${backup.storagePath} cannot be reached; nothing was changed`, { folder: backup.storagePath });

  deps.record?.note("expected", backup.counts);
  return deps.runJob("restore a backup", async () => {
    // A restore or move left unfinished is undone first: a new journal would forget where the old brain is
    await recoverMoveBack(ctx);
    if (backup.engine === "postgres") {
      deps.record?.step("database");
      finishSwap(ctx);
      // With a damaged config the backup's brain folder names the server
      const url = readBrainConfig(isConfigDamaged ? join(folder, BRAIN_PART) : brain).database_url;
      if (typeof url === "string" && (await isOwnDatabaseDamaged(ctx, currentServerUrl(ctx, url)))) {
        const restored = await restoreOverDamaged(ctx, deps, backup, url, connection, isConfigDamaged);
        if (request.isGivingUpUpdateRecovery) giveUpUpdateRecovery(ctx);
        return restored;
      }
    }
    const databaseUrl = backup.engine === "postgres" ? await restoreIntoDatabase(ctx, deps, backup, request, isConfigDamaged ? join(folder, BRAIN_PART) : brain) : undefined;
    const previousUrl = !isConfigDamaged && existsSync(join(brain, "config.json")) ? readBrainConfig(brain).database_url : undefined;
    const setAside = existsSync(brain) ? planReplacedFolder(ctx, brain) : null;
    const runner = deps.runner(ctx);
    // A folder that is gone since the backup gets nothing written into it
    const folders = backup.outsideFolders.filter((path) => existsSync(path));
    const currentMarks = readFolderMarks(folders);
    const paths = new Set(currentMarks.map((mark) => mark.path));
    const marks = backup.marks.filter((mark) => paths.has(mark.path));
    try {
      // The marks as they are now go into the journal: a failed or cut-off restore writes them back
      writeJournal(ctx, { pid: process.pid, brainDir: brain, asideDir: setAside ?? "", marks: currentMarks, isNewFolder: !setAside });
      // The token is issued after the switch: a failed restore must not replace the stored one
      deps.record?.step("copy");
      await restoreBrain(ctx, { from: join(folder, BRAIN_PART), target: brain, setAside, databaseUrl, marks }, runner, async () => {});
      // A newer gbrain upgrades the restored brain before it is counted
      if (compareGbrainVersions(installed, backup.gbrainVersion) > 0 && (await runner.run(MIGRATE_ARGS, { timeoutMs: MIGRATE_TIMEOUT_MS })).exitCode !== 0) {
        throw new DockError("gbrain_migrate_failed", m("rare.upgradeFailedKept"));
      }
      deps.record?.step("check");
      if (backup.engine === "pglite") {
        // Counted as this backup was: an earlier one stored what recall answered
        const { counts: restored } = await flatCounts(runner, { countsFactRows: !!backup.factsRule });
        deps.record?.note("restored", restored);
        assertSameCounts(backup.counts, restored);
      }
      // Attachments kept outside the brain folder: only the missing files come back
      if (backup.storagePath) cpSync(join(folder, STORAGE_PART), backup.storagePath, { recursive: true, force: false });
      markSwitched(ctx);
      // Only now: a restore that failed leaves the recovery waiting
      if (request.isGivingUpUpdateRecovery) giveUpUpdateRecovery(ctx);
    } catch (error) {
      // The old folder goes back before the error is passed on
      await recoverMoveBack(ctx);
      throw error;
    }
    const keptDamagedConfig = isConfigDamaged && setAside ? keepDamagedConfig(ctx, deps, setAside) : null;
    if (previousUrl) noteDatabase(ctx, previousUrl);
    deps.record?.step("connect");
    await connectMovedBrain(ctx, connection);
    return { setAside, keptDamagedConfig };
  });
}
