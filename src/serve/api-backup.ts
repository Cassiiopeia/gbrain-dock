// /backup: back the brain up and restore a backup, both in the background; the screen follows GET /backup.

import { gbrainBackupRoot } from "../core/gbrain-backup.ts";
import { startAction, withLogId } from "../core/action-log.ts";
import { copyOwedAttachments, readOwedAttachments } from "../backup/attachments.ts";
import { finishDamagedRestore } from "../backup/damaged-restore.ts";
import { revertRepair } from "../backup/restore-repair.ts";
import { pendingRestoreHold, readPendingRestore } from "../core/pending-restore.ts";
import { connectMovedBrain } from "../database/move-back-connection.ts";
import { isRestoreUpgradeOwed, isTokenPending } from "../database/move-back-journal.ts";
import { createBackup, type BackupDeps, compareGbrainVersions, gbrainVersion } from "../backup/create.ts";
import { BackupRefusal } from "../backup/refusal.ts";
import { restoreBackup } from "../backup/restore.ts";
import { listBrainBackups } from "../backup/store.ts";
import { readStrayDatabaseReport } from "../backup/stray-database.ts";
import type { Ctx } from "../core/context.ts";
import { findSplitBrain } from "../core/linked-brain.ts";
import { isBrainDatabaseOff } from "../database/private-server.ts";
import { explainFailure } from "../core/failure-reason.ts";
import { m } from "../core/i18n.ts";
import { DockError, ok } from "../core/contract.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import type { BackupRun, BackupView } from "../ui/types-backup.ts";
import { forgetRepair } from "../onboarding/brain-repair-record.ts";
import { brainRepairRoutes } from "./api-brain-repair.ts";
import { body, type RouteHandler } from "./api-system.ts";
import { heldRecoveryReason } from "../core/gbrain-update-marker.ts";

interface BackupRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  runJob: BackupDeps["runJob"];
  issueToken: (ctx: Ctx, runner: GbrainRunner) => Promise<void>;
  reconnectTools: (ctx: Ctx) => Promise<unknown>;
}

const IDLE: BackupRun = { phase: "idle", step: null, action: null, error: null, refusal: null, keptFolder: null, keptDamagedConfig: null };

/** Access and space problems get plain words in front of the system message; anything else is shown as it is. */
function failureMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const { code, text, hint } = explainFailure(raw);
  return code === "permission" || code === "disk_full" ? `${text} · ${hint} (${raw})` : raw;
}

/** A restore over a damaged database whose last steps have not passed, for the screen. */
function owedRestoreView(ctx: Ctx): BackupView["owedRestore"] {
  const hold = pendingRestoreHold(ctx);
  if (!hold) return null;
  const owed = readPendingRestore(ctx);
  return { reason: hold.message, setAside: owed && !("unreadableFile" in owed) ? owed.setAside : null, canUpdate: isRestoreUpgradeOwed(ctx) };
}

/** Attachments a restore could not copy back yet, for the screen. */
function owedAttachmentsView(ctx: Ctx): BackupView["owedAttachments"] {
  const owed = readOwedAttachments(ctx);
  if (!owed) return null;
  if ("unreadableFile" in owed) return { folder: null, reason: m("rare.restoreRecordUnreadable", { file: owed.unreadableFile }) };
  return { folder: owed.storagePath, reason: owed.failure ?? null };
}

export function backupRoutes(deps: BackupRouteDeps): Record<string, RouteHandler> {
  let run: BackupRun = IDLE;
  const isBusy = () => run.phase === "backingUp" || run.phase === "restoring";

  const start = (action: "backup" | "restore", values: { backup?: string }, task: (ctx: Ctx, backupDeps: BackupDeps) => Promise<Partial<Pick<BackupRun, "keptFolder" | "keptDamagedConfig">>>) => {
    if (isBusy()) throw new DockError("bad_request", m("rare.backupBusy"));
    if (isBrainDatabaseOff(deps.requestCtx(false))) throw new DockError("gbrain_unreachable", m("database.offByUser"));
    run = { ...IDLE, phase: action === "backup" ? "backingUp" : "restoring", action };
    const ctx = deps.requestCtx(true);
    const job = startAction(ctx, `backup.${action === "backup" ? "create" : action}`, values);
    const runJob: BackupDeps["runJob"] = (label, task) => deps.runJob(label, async () => {
      // The queue starts the server again after the task and before it answers
      try {
        return await task();
      } finally {
        run = { ...run, isWaitingServer: true };
      }
    });
    const backupDeps: BackupDeps = { runner: makeGbrainRunner, runJob, onStep: (step) => {
      job.step(step);
      run = { ...run, step, isWaitingServer: false };
    } };
    void task(ctx, { ...backupDeps, record: job })
      .then((kept) => {
        job.done();
        run = { ...IDLE, ...kept, phase: "done", action };
      })
      .catch((error: unknown) => {
        const refusal = error instanceof BackupRefusal ? { reason: error.reason, values: error.values } : null;
        job.fail(error, { refusal: refusal?.reason });
        run = { ...IDLE, phase: "failed", action, error: withLogId(failureMessage(error), job.id), refusal };
      });
    return ok("backup", "started", { started: true }, { apply: true });
  };

  return {
    ...brainRepairRoutes(deps),
    "GET /backup": async () => {
      const ctx = deps.requestCtx(false);
      const listed = listBrainBackups(ctx);
      const installed = listed.length && !isBusy() ? await gbrainVersion(makeGbrainRunner(ctx)) : "";
      const view: BackupView = { run, folder: gbrainBackupRoot(ctx), backups: listed.map((backup) => ({ ...backup, isUpgradedOnRestore: !!installed && compareGbrainVersions(installed, backup.gbrainVersion) > 0 })), splitBrain: findSplitBrain(ctx), strayDatabase: readStrayDatabaseReport(ctx), isUpdateRecoveryWaiting: heldRecoveryReason(ctx) !== null, owedAttachments: owedAttachmentsView(ctx), owedRestore: owedRestoreView(ctx) };
      return ok("backup", "status", view);
    },
    "POST /backup/finish": async () =>
      start("restore", {}, async (ctx, backupDeps) => {
        await backupDeps.runJob("finish a restore", async () => {
          await revertRepair(ctx);
          await finishDamagedRestore(ctx, backupDeps);
        });
        if (isTokenPending(ctx)) await connectMovedBrain(ctx, { issueToken: () => deps.issueToken(ctx, makeGbrainRunner(ctx)), reconnectTools: () => deps.reconnectTools(ctx) });
        return {};
      }),
    "POST /backup/attachments": async () => {
      if (isBusy()) throw new DockError("bad_request", m("rare.backupBusy"));
      copyOwedAttachments(deps.requestCtx(true));
      return ok("backup", "attachments", { started: true }, { apply: true });
    },
    "POST /backup/create": async () => start("backup", {}, async (ctx, backupDeps) => (await createBackup(ctx, backupDeps), {})),
    "POST /backup/restore": async (req) => {
      const request = await body<{ name: string; database?: string; isGivingUpUpdateRecovery?: boolean }>(req);
      return start("restore", { backup: String(request.name) }, async (ctx, backupDeps) => {
        const connection = { issueToken: () => deps.issueToken(ctx, makeGbrainRunner(ctx)), reconnectTools: () => deps.reconnectTools(ctx) };
        const { setAside, keptDamagedConfig } = await restoreBackup(ctx, backupDeps, { name: String(request.name), database: request.database?.trim() || undefined, isGivingUpUpdateRecovery: request.isGivingUpUpdateRecovery === true }, connection);
        // The restored brain may be from before a repair: looked at again at the next start
        forgetRepair(ctx);
        return { keptFolder: setAside, keptDamagedConfig };
      });
    },
  };
}
