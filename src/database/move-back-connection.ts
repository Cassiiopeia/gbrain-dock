// The new brain has no token after a move back: Dock gets one and the AI tools are told. A failure is kept
// and shown, never thrown: the brain has already moved, so neither the move nor Dock's start fails over it.

import { makeAppLog } from "../core/app-log.ts";
import type { Ctx } from "../core/context.ts";
import { forgetPendingToken, noteOwedConnection } from "./move-back-journal.ts";

export interface ConnectionSteps {
  issueToken: () => Promise<void>;
  /** Throws when an AI tool could not be told. */
  reconnectTools: () => Promise<unknown>;
}

export function keepOwedConnection(ctx: Ctx, error: unknown): void {
  const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
  noteOwedConnection(ctx, reason);
  makeAppLog(ctx).error("database", `[database move back] connection still owed: ${reason}`);
}

export async function connectMovedBrain(ctx: Ctx, steps: ConnectionSteps): Promise<boolean> {
  try {
    await steps.issueToken();
    await steps.reconnectTools();
    forgetPendingToken(ctx);
    return true;
  } catch (error) {
    // Kept in the marker for the screen and the next start
    keepOwedConnection(ctx, error);
    return false;
  }
}
