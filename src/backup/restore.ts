// "Restore" never overwrites: the brain in use is set aside, the backup takes its place, a PostgreSQL dump goes
// into an empty database. A failure or a cut-off puts the old folder back (the journal of the move back).
// Dock's own server that cannot start gets a new data folder first; a failed restore puts the broken one back.

import { cpSync, existsSync } from "node:fs";
import { rebuildBrokenServer } from "../database/private-server-rebuild.ts";
import { join } from "node:path";
import { planReplacedFolder, restoreBrain } from "../core/brain-restore.ts";
import { brainDir, inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { databasePassword } from "../core/database-secret.ts";
import { DockError } from "../core/contract.ts";
import { MIGRATE_ARGS } from "../core/gbrain-install.ts";
import { connectMovedBrain, type ConnectionSteps } from "../database/move-back-connection.ts";
import { markSwitched, recoverMoveBack, writeJournal } from "../database/move-back-journal.ts";
import { readFolderMarks } from "../database/move-back-sources.ts";
import { noteDatabase } from "../database/kept-copies.ts";
import { createFreshDatabase } from "../database/new-database.ts";
import { ownServerToolFolders } from "../database/private-server.ts";
import { assertSameCounts, type BackupDeps, compareGbrainVersions, flatCounts, gbrainVersion, readBrainConfig } from "./create.ts";
import { isEmptyDatabase, missingSetup, parsedUrl, restoreDatabase, serverMajor, tableCounts } from "./postgres.ts";
import { findPostgresTools } from "./postgres-tools.ts";
import { BackupRefusal } from "./refusal.ts";
import { backupFolder, BRAIN_PART, DUMP_PART, listBrainBackups, type Backup, STORAGE_PART } from "./store.ts";

const MIGRATE_TIMEOUT_MS = 30 * 60 * 1000;

export interface RestoreRequest {
  name: string;
  /** PostgreSQL: an empty database the person made; without it Dock makes one. */
  database?: string;
}

/** The new database holding the dump, counted; the current one is not touched. */
async function restoreIntoDatabase(ctx: Ctx, deps: BackupDeps, backup: Backup, request: RestoreRequest): Promise<string> {
  const currentUrl = readBrainConfig(brainDir(ctx)).database_url!;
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

/** The database of a PostgreSQL backup; Dock's own server that cannot start is set up again first. */
async function restoreDatabasePart(ctx: Ctx, deps: BackupDeps, backup: Backup, request: RestoreRequest): Promise<string> {
  deps.record?.step("database");
  const url = readBrainConfig(brainDir(ctx)).database_url;
  const rebuilt = typeof url === "string" ? await rebuildBrokenServer(ctx, url) : null;
  if (rebuilt) deps.record?.note("database-rebuilt", { kept: rebuilt.kept });
  try {
    return await restoreIntoDatabase(ctx, deps, backup, request);
  } catch (error) {
    // back as it was found, then passed on unchanged
    await rebuilt?.undo();
    throw error;
  }
}

export async function restoreBackup(ctx: Ctx, deps: BackupDeps, request: RestoreRequest, connection: ConnectionSteps): Promise<{ setAside: string | null }> {
  const backup = listBrainBackups(ctx).find((known) => known.name === request.name);
  if (!backup) throw new BackupRefusal("incomplete", "this backup is not there or was not finished");
  const installed = await gbrainVersion(deps.runner(ctx));
  if (compareGbrainVersions(backup.gbrainVersion, installed) > 0) {
    throw new BackupRefusal("olderGbrain", `this backup was made with gbrain ${backup.gbrainVersion}; the installed ${installed} is older`, { backup: backup.gbrainVersion, installed });
  }
  if (backup.engine === "postgres" && inspectBrain(ctx).engine !== "postgres") throw new BackupRefusal("notOnPostgres", "move the brain to PostgreSQL first, then restore this backup");

  const brain = brainDir(ctx);
  const folder = backupFolder(ctx, backup.name);
  if (!existsSync(join(folder, BRAIN_PART, "config.json"))) throw new DockError("internal", "the backup has no brain folder");

  deps.record?.note("expected", backup.counts);
  return deps.runJob("restore a backup", async () => {
    const databaseUrl = backup.engine === "postgres" ? await restoreDatabasePart(ctx, deps, backup, request) : undefined;
    const previousUrl = existsSync(join(brain, "config.json")) ? readBrainConfig(brain).database_url : undefined;
    const setAside = existsSync(brain) ? planReplacedFolder(ctx, brain) : null;
    const runner = deps.runner(ctx);
    // A folder that is gone since the backup gets nothing written into it
    const folders = backup.outsideFolders.filter((path) => existsSync(path));
    const current = readFolderMarks(folders);
    const paths = new Set(current.map((mark) => mark.path));
    const marks = backup.marks.filter((mark) => paths.has(mark.path));
    try {
      // The marks as they are now go into the journal: a failed or cut-off restore writes them back
      writeJournal(ctx, { pid: process.pid, brainDir: brain, asideDir: setAside ?? "", marks: current, isNewFolder: !setAside });
      // The token is issued after the switch: a failed restore must not replace the stored one
      deps.record?.step("copy");
      await restoreBrain(ctx, { from: join(folder, BRAIN_PART), target: brain, setAside, databaseUrl, marks }, runner, async () => {});
      // A newer gbrain upgrades the restored brain before it is counted
      if (compareGbrainVersions(installed, backup.gbrainVersion) > 0 && (await runner.run(MIGRATE_ARGS, { timeoutMs: MIGRATE_TIMEOUT_MS })).exitCode !== 0) {
        throw new DockError("gbrain_migrate_failed", "gbrain could not upgrade the restored brain; the brain in use was not changed");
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
    } catch (error) {
      // The old folder goes back before the error is passed on
      await recoverMoveBack(ctx);
      throw error;
    }
    if (previousUrl) noteDatabase(ctx, previousUrl);
    deps.record?.step("connect");
    await connectMovedBrain(ctx, connection);
    return { setAside };
  });
}
