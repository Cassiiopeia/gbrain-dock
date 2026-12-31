// What a start owes a move back or a restore that was cut off: end its gbrain commands, put the old brain back, or,
// when the switch already happened, run what is left and try to give the new brain Dock's token and tell the AI tools.

import { copyOwedAttachments, readOwedAttachments } from "../backup/attachments.ts";
import { revertRepair } from "../backup/restore-repair.ts";
import { errorMessage } from "../core/errors.ts";
import { finishDamagedRestore } from "../backup/damaged-restore.ts";
import type { Ctx } from "../core/context.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { hasRepairJournal, readPendingRestore } from "../core/pending-restore.ts";
import { connectMovedBrain } from "../database/move-back-connection.ts";
import { isTokenPending, recoverMoveBack } from "../database/move-back-journal.ts";
import { finishCutSwap } from "../database/private-server.ts";
import { endOrphanGbrainRuns } from "../serve/orphan-runs.ts";
import type { MaintenanceQueue } from "../serve/queue.ts";
import { requireHarnessReconnected } from "./brain.ts";
import { issueMcpToken } from "./setup-brain.ts";

export async function finishInterruptedMoveBack(ctx: Ctx): Promise<void> {
  // Its children first: a leftover gbrain command would keep writing while folders are put back
  await endOrphanGbrainRuns(ctx);
  // A failure here stops the start: the state of the folders is unknown
  await recoverMoveBack(ctx);
  // A folder switch cut off before the database started
  await finishCutSwap(ctx);
  try {
    // A newer gbrain was being tried over a restore when Dock stopped
    await revertRepair(ctx);
  } catch (error) {
    // The journal stays: the server is held, Dock starts
    process.stderr.write(`[restore recovery] failed : ${errorMessage(error)}\n`);
  }
  await connectIfOwed({ ...ctx, apply: true });
}

/** A failure here does not stop anything: the brain is whole, only the token is owed. */
async function connectIfOwed(applying: Ctx): Promise<void> {
  if (!isTokenPending(applying)) return;
  await connectMovedBrain(applying, { issueToken: async () => issueMcpToken(applying, makeGbrainRunner(applying)), reconnectTools: () => requireHarnessReconnected(applying) });
}

/**
 * What a restore over a damaged database still owes, as a job once the screen is up: the upgrade can take long.
 * The server stays off through its hold until the steps pass.
 */
export function queueOwedRestore(ctx: Ctx, queue: MaintenanceQueue): void {
  // An open try counts too: putting it back needs the server stopped, and started again
  const isBrainOwed = readPendingRestore(ctx) !== null || hasRepairJournal(ctx);
  if (!isBrainOwed && !readOwedAttachments(ctx)) return;
  const applying = { ...ctx, apply: true };
  queue.submit({
    kind: "gbrain_cli",
    label: "finish a restore",
    // Copying attachments does not need the brain to itself
    stopServer: isBrainOwed,
    run: async () => {
      // First: the steps never run over a try that is half put back
      await revertRepair(applying);
      await finishDamagedRestore(applying, { runner: makeGbrainRunner });
      copyOwedAttachments(applying);
      await connectIfOwed(applying);
    },
  });
}
