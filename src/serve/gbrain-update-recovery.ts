// What an interrupted gbrain update left behind, put right before the server starts.

import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { removeDisposableCopies } from "../core/gbrain-restore.ts";
import { recoverInterruptedUpdate } from "../core/gbrain-update.ts";
import { realProcessOps } from "./proc.ts";
import type { GbrainServer } from "./server.ts";

export async function recoverGbrainUpdate(ctx: Ctx, server: GbrainServer): Promise<void> {
  try {
    const recovered = await recoverInterruptedUpdate(ctx, realProcessOps.isAlive);
    if (recovered) server.log.write("gbrain-update", recovered);
    for (const path of removeDisposableCopies(ctx)) server.log.write("gbrain-update", `removed a leftover copy: ${path}`);
  } catch (e) {
    // The backup folder stays in place for a manual restore; the server start reports a missing gbrain itself.
    server.log.write("gbrain-update", `recovery after an interrupted update failed: ${errorMessage(e)}`);
  }
}
