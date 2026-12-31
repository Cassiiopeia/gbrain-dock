// What a start owes a move back or a restore that was cut off: end its gbrain commands, put the old brain back, or,
// when the switch already happened, run what is left and try to give the new brain Dock's token and tell the AI tools.

import { copyOwedAttachments } from "../backup/attachments.ts";
import { finishDamagedRestore } from "../backup/damaged-restore.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { connectMovedBrain } from "../database/move-back-connection.ts";
import { isTokenPending, recoverMoveBack } from "../database/move-back-journal.ts";
import { finishCutSwap } from "../database/private-server.ts";
import { endOrphanGbrainRuns } from "../serve/orphan-runs.ts";
import { requireHarnessReconnected } from "./brain.ts";
import { issueMcpToken } from "./setup-brain.ts";

export async function finishInterruptedMoveBack(ctx: Ctx): Promise<void> {
  // Its children first: a leftover gbrain command would keep writing while folders are put back
  await endOrphanGbrainRuns(ctx);
  // A failure here stops the start: the state of the folders is unknown
  await recoverMoveBack(ctx);
  const applying = { ...ctx, apply: true };
  try {
    // A folder switch cut off before the database started: the record to finish from is in the switched brain folder
    await finishCutSwap(applying);
    // A restore over a damaged database that was cut off after its switch: its last steps run now
    await finishDamagedRestore(applying, { runner: makeGbrainRunner });
  } catch (error) {
    // Kept in its record: the server stays off and the screen says why, Dock still starts
    process.stderr.write(`[restore recovery] failed : ${errorMessage(error)}\n`);
  }
  // Left by a restore whose attachment drive was not there
  copyOwedAttachments(applying);
  if (!isTokenPending(ctx)) return;
  // A failure here does not: the brain is whole, only the token is owed
  await connectMovedBrain(applying, { issueToken: async () => issueMcpToken(applying, makeGbrainRunner(applying)), reconnectTools: () => requireHarnessReconnected(applying) });
}
