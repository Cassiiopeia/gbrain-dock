// Dock's own PostgreSQL over the life of Dock: started with it, started again when it dies, left off while the person
// keeps it off, stopped when Dock ends.

import { startAction } from "../core/action-log.ts";
import { makeAppLog } from "../core/app-log.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { realProcessOps } from "../serve/proc.ts";
import { isBrainDatabaseOff, isPrivateServerSetUp, isStoppedByUser, startServer, stopPrivateServer } from "./private-server.ts";
import { serverLayout } from "./private-server-layout.ts";
import { postmasterPid } from "./private-server-process.ts";

/** A start of Dock waits this long for another command, then goes on without the database and tries again */
const START_LOCK_WAIT_MS = 5_000;
const RETRY_MS = 15_000;
const ALIVE_MS = 10_000;

let retry: ReturnType<typeof setTimeout> | null = null;
let startError: string | null = null;
let startFailure: unknown = null;
/** Counts stops: a start still running when Dock stopped must not bring the database back. */
let stops = 0;
/** Why the last start with Dock failed, for the screen. */
export const lastServerError = (): string | null => startError;
/** The same failure as it was thrown: its code says what it was in every language. */
export const lastServerFailure = (): unknown => startFailure;

let onUserStop: ((isStopped: boolean) => void) | null = null;
let wasUserStopped = false;
/**
 * Turned off by the person (from this process or another): the gbrain server rests with its database instead of failing
 * again and again, and comes back when the database is turned on.
 */
export function watchUserStop(ctx: Ctx, server: { stop(): Promise<void>; log: { write(source: string, line: string): void } }, startServerAgain: () => Promise<unknown>): void {
  onUserStop = (isStopped) => {
    if (!isStopped) void startServerAgain().catch((e: unknown) => server.log.write("database", `server start failed: ${errorMessage(e)}`));
    else if (isBrainDatabaseOff(ctx)) void server.stop();
  };
}

/** Looks at the mark now instead of at the next turn of the loop. */
export function noteUserStop(ctx: Ctx): void {
  const isStopped = isStoppedByUser(ctx);
  if (isStopped === wasUserStopped) return;
  wasUserStopped = isStopped;
  onUserStop?.(isStopped);
}

/**
 * Starts the database with Dock and keeps it running. A failure must not stop or hold up Dock: the reason goes to
 * Dock's log and the start is tried again until it works or Dock stops.
 */
export async function startWithDock(ctx: Ctx): Promise<void> {
  if (retry) clearTimeout(retry);
  retry = null;
  const began = stops;
  // The work log gets a start that had something to start; retries of one that failed go to Dock's log alone
  const isDown = isPrivateServerSetUp(ctx) && !isStoppedByUser(ctx) && !isProcessAlive(ctx);
  const action = startError === null && isDown ? startAction(ctx, "database.private-start", { reason: "not running" }) : null;
  try {
    await startServer(ctx, false, START_LOCK_WAIT_MS);
    if (startError !== null) startAction(ctx, "database.private-start", { reason: "tried again after a failed start" }).done();
    action?.done();
    startError = null;
    startFailure = null;
  } catch (error) {
    // Dock goes on: what needs the database says so itself, and the start is tried again
    action?.fail(error);
    startError = errorMessage(error);
    startFailure = error;
    makeAppLog(ctx).error("database", `${errorMessage(error)} (trying again in ${RETRY_MS / 1000} s)`);
  }
  if (began === stops) lookAgain(ctx, startError ? RETRY_MS : ALIVE_MS);
}

/** The number alone is cheap to ask; the health watch also checks whose process it is. */
function isProcessAlive(ctx: Ctx): boolean {
  const pid = postmasterPid(serverLayout(ctx));
  return pid !== null && realProcessOps.isAlive(pid);
}

/** A failed start is tried again; a database that died since is started again. */
function lookAgain(ctx: Ctx, delayMs: number): void {
  if (retry) clearTimeout(retry);
  retry = setTimeout(() => {
    noteUserStop(ctx);
    // Turned off by the person: not a failure, and nothing to start
    if (isStoppedByUser(ctx)) {
      startError = null;
      startFailure = null;
      return lookAgain(ctx, ALIVE_MS);
    }
    const isFine = !startError && (!isPrivateServerSetUp(ctx) || isProcessAlive(ctx));
    if (isFine) return lookAgain(ctx, delayMs);
    void startWithDock(ctx);
  }, delayMs);
  retry.unref?.();
}

export async function stopWithDock(ctx: Ctx): Promise<void> {
  stops++;
  if (retry) clearTimeout(retry);
  retry = null;
  try {
    await stopPrivateServer(ctx);
  } catch (error) {
    // Dock still ends: the next start clears what is left
    makeAppLog(ctx).error("database", errorMessage(error));
  }
}
