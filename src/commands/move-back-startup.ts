// What a start owes a move back that was cut off: end its gbrain commands, put the old brain back, or, when the
// switch already happened, give the new brain Dock's token and tell the AI tools.

import type { Ctx } from "../core/context.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { forgetPendingToken, isTokenPending, recoverMoveBack } from "../database/move-back-journal.ts";
import { endOrphanGbrainRuns } from "../serve/orphan-runs.ts";
import { reconnectHarness } from "./brain.ts";
import { issueMcpToken } from "./setup-brain.ts";

export async function finishInterruptedMoveBack(ctx: Ctx): Promise<void> {
  // Its children first: a leftover gbrain command would keep writing while folders are put back
  await endOrphanGbrainRuns(ctx);
  await recoverMoveBack(ctx);
  if (!isTokenPending(ctx)) return;
  const applying = { ...ctx, apply: true };
  await issueMcpToken(applying, makeGbrainRunner(applying));
  await reconnectHarness(applying);
  forgetPendingToken(ctx);
}
