// What a start owes a move back that was cut off: end its gbrain commands, put the old brain back, or, when the
// switch already happened, try to give the new brain Dock's token and tell the AI tools.

import type { Ctx } from "../core/context.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { connectMovedBrain } from "../database/move-back-connection.ts";
import { isTokenPending, recoverMoveBack } from "../database/move-back-journal.ts";
import { endOrphanGbrainRuns } from "../serve/orphan-runs.ts";
import { requireHarnessReconnected } from "./brain.ts";
import { issueMcpToken } from "./setup-brain.ts";

export async function finishInterruptedMoveBack(ctx: Ctx): Promise<void> {
  // Its children first: a leftover gbrain command would keep writing while folders are put back
  await endOrphanGbrainRuns(ctx);
  // A failure here stops the start: the state of the folders is unknown
  await recoverMoveBack(ctx);
  if (!isTokenPending(ctx)) return;
  // A failure here does not: the brain is whole, only the token is owed
  const applying = { ...ctx, apply: true };
  await connectMovedBrain(applying, { issueToken: async () => issueMcpToken(applying, makeGbrainRunner(applying)), reconnectTools: () => requireHarnessReconnected(applying) });
}
