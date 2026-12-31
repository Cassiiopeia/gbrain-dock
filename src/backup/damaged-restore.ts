// Restoring a backup over Dock's own damaged database: built beside and switched, then the finishing steps.
// The old database is broken, so a failure after the switch is never undone: the steps are run again instead,
// at the next start, until they all pass. Each of them is safe to repeat. Attachments are copied apart from these.

import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { stamp } from "../core/fsutil.ts";
import { MIGRATE_ARGS } from "../core/gbrain-install.ts";
import { rebindRelocatedSources } from "../core/brain-rebind.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { giveUpUpdateRecovery } from "../core/gbrain-update.ts";
import { m } from "../core/i18n.ts";
import { forgetPendingRestore, readPendingRestore, setAsideRepairJournal, writePendingRestore, type PendingRestore } from "../core/pending-restore.ts";
import { brainDir } from "../core/brain.ts";
import { connectMovedBrain, type ConnectionSteps } from "../database/move-back-connection.ts";
import { noteOwedConnection } from "../database/move-back-journal.ts";
import { readFolderMarks, restoreFolderMarks } from "../database/move-back-sources.ts";
import { restoreBesideAndSwitch } from "../database/private-server-restore.ts";
import { currentServerUrl, startPrivateServer } from "../database/private-server.ts";
import { type BackupDeps, compareGbrainVersions, gbrainVersion } from "./create.ts";
import { copyOwedAttachments, writeOwedAttachments } from "./attachments.ts";
import type { Backup } from "./store.ts";

export const MIGRATE_TIMEOUT_MS = 30 * 60 * 1000;

/** Renamed, not deleted: the person can still look at it, and nothing reads it as a config again. Null when it cannot be. */
export function keepDamagedConfig(ctx: Ctx, deps: Pick<BackupDeps, "record">, setAside: string): string | null {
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

/** Whether the folder of a source is known and not there (another drive, a folder deleted since). */
async function isSourceFolderGone(runner: GbrainRunner, source: string): Promise<boolean> {
  const listed = (await runner.run(["sources", "list", "--json"])).json as { sources?: { id: string; local_path?: string | null }[] } | null;
  const folder = listed?.sources?.find((known) => known.id === source)?.local_path;
  return !!folder && !existsSync(folder);
}

/** Re-stamps the sources of the restored brain; a source gbrain could not re-stamp keeps the step owed. */
async function assertSourcesRebound(runner: GbrainRunner): Promise<void> {
  if (!runner.locate()) return;
  const failed: string[] = [];
  for (const result of await rebindRelocatedSources(runner)) {
    // A source whose folder is not there cannot be re-stamped and must not keep the whole brain off:
    // gbrain refuses writes to it until it is
    if (result.outcome === "failed" && !(await isSourceFolderGone(runner, result.source))) failed.push(`${result.source}: ${result.detail}`);
  }
  if (failed.length) throw new DockError("internal", failed.join("; "));
}

async function runOwedSteps(ctx: Ctx, deps: Pick<BackupDeps, "runner" | "record">, owed: PendingRestore): Promise<void> {
  const { backup } = owed;
  // First: a start would otherwise put the backup from before an update over the restored one
  if (owed.isGivingUpUpdateRecovery) giveUpUpdateRecovery(ctx);
  await startPrivateServer(ctx);
  const runner = deps.runner(ctx);
  // A folder that is gone since the backup gets nothing written into it
  const current = readFolderMarks(backup.outsideFolders.filter((path) => existsSync(path)));
  const paths = new Set(current.map((mark) => mark.path));
  restoreFolderMarks(backup.marks.filter((mark) => paths.has(mark.path)));
  await assertSourcesRebound(runner);
  const installed = await gbrainVersion(runner);
  // No answer is not "not newer": the upgrade would be skipped and the brain served
  if (!installed) throw new DockError("gbrain_migrate_failed", m("rare.upgradeFailed"));
  if (compareGbrainVersions(installed, backup.gbrainVersion) > 0 && (await runner.run(MIGRATE_ARGS, { timeoutMs: MIGRATE_TIMEOUT_MS })).exitCode !== 0) {
    throw new DockError("gbrain_migrate_failed", m("rare.upgradeFailed"));
  }
}

/** Runs what a restore still owes; null when it owes nothing. Attachments and the AI tool connection may stay owed. */
export async function finishDamagedRestore(ctx: Ctx, deps: Pick<BackupDeps, "runner" | "record">): Promise<{ setAside: string; keptDamagedConfig: string | null } | null> {
  const owed = readPendingRestore(ctx);
  if (!owed) return null;
  if ("unreadableFile" in owed) throw new DockError("recovery_required", m("rare.restoreRecordUnreadable", { file: owed.unreadableFile }));
  try {
    await runOwedSteps(ctx, deps, owed);
  } catch (error) {
    // Kept for the screen; the record stays, so the next start tries again
    const failure = errorMessage(error).split("\n")[0]!;
    writePendingRestore(brainDir(ctx), { ...owed, failure, isUpgradeFailed: error instanceof DockError && error.code === "gbrain_migrate_failed" });
    throw new DockError("recovery_required", m("rare.restoreUnfinishedWhy", { failure }));
  }
  const keptDamagedConfig = owed.isConfigDamaged ? keepDamagedConfig(ctx, deps, owed.setAside) : null;
  // Noted before the record goes: a cut in between must not lose the connection
  noteOwedConnection(ctx, "");
  const { name: backupName, storagePath } = owed.backup;
  // A backup without attachments leaves an earlier restore's copy owed
  if (storagePath) writeOwedAttachments(ctx, { backupName, storagePath });
  forgetPendingRestore(ctx);
  copyOwedAttachments(ctx);
  return { setAside: owed.setAside, keptDamagedConfig };
}

/** Dock's own database is damaged: the backup takes its place, then the steps every restore ends with. */
export async function restoreOverDamaged(ctx: Ctx, deps: BackupDeps, backup: Backup, url: string, connection: ConnectionSteps, request: { isConfigDamaged: boolean; isGivingUpUpdateRecovery: boolean }): Promise<{ setAside: string; keptDamagedConfig: string | null }> {
  const setAside = await restoreBesideAndSwitch(ctx, backup, currentServerUrl(ctx, url), request);
  deps.record?.note("switched", { setAside });
  setAsideRepairJournal(ctx);
  const finished = await finishDamagedRestore(ctx, deps);
  if (!finished) throw new DockError("internal", "the record of the switched restore is not in the brain folder");
  deps.record?.step("connect");
  await connectMovedBrain(ctx, connection);
  return finished;
}
