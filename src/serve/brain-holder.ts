// Who holds the brain database right now: gbrain records the owner of an open PGLite brain in <database>/.gbrain-lock/lock.
// Read-only: gbrain-dock never stops or edits what it finds here; a server the user started is theirs.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { realProcessOps } from "./proc.ts";

export interface BrainHolder {
  pid: number;
  /** The holder runs `gbrain serve` (an HTTP server or an AI tool's stdio session), not a one-off command. */
  isServe: boolean;
  /** `gbrain serve --http`: other tools can connect to it. */
  isHttp: boolean;
  /** The --port the holder was started with; null when it used gbrain's default. */
  port: number | null;
}

interface LockRecord {
  pid?: unknown;
  argv?: unknown;
  command?: unknown;
  subcommand?: unknown;
}

/** Words of the holder's command line: argv when recorded, else the command text. */
function lockWords(record: LockRecord): string[] {
  if (Array.isArray(record.argv)) return record.argv.map(String);
  return typeof record.command === "string" ? record.command.trim().split(/\s+/) : [];
}

/** --port N or --port=N from a command line; null when absent or not a valid port. */
export function portOfCommandWords(words: string[]): number | null {
  for (let i = 0; i < words.length; i++) {
    const value = words[i] === "--port" ? words[i + 1] : words[i]?.startsWith("--port=") ? words[i]!.slice("--port=".length) : undefined;
    const port = Number(value);
    if (value !== undefined && Number.isInteger(port) && port > 0 && port <= 65535) return port;
  }
  return null;
}

/** The live process that has the brain database open, or null (no PGLite brain, no lock, or its owner is gone). */
export function readBrainHolder(ctx: Pick<Ctx, "gbrainHome">, isAlive: (pid: number) => boolean = realProcessOps.isAlive): BrainHolder | null {
  const databasePath = inspectBrain(ctx).databasePath;
  if (!databasePath) return null;
  let record: LockRecord;
  try {
    record = JSON.parse(readFileSync(join(databasePath, ".gbrain-lock", "lock"), "utf8")) as LockRecord;
  } catch {
    // No lock file or a half-written one: nobody is known to hold the brain.
    return null;
  }
  const pid = Number(record.pid);
  if (!Number.isInteger(pid) || pid <= 0 || !isAlive(pid)) return null;
  const words = lockWords(record);
  const isServe = record.subcommand === "serve" || words.slice(0, 2).includes("serve");
  return { pid, isServe, isHttp: isServe && words.includes("--http"), port: portOfCommandWords(words) };
}

/** A gbrain command holds the brain, so another gbrain run would wait for its lock. A running `gbrain serve` answers others instead. */
export function isBrainBusy(ctx: Pick<Ctx, "gbrainHome">): boolean {
  const holder = readBrainHolder(ctx);
  return holder !== null && !holder.isServe;
}

/** false when a command still holds the brain after the wait; a short one (a read of anybody's) has let go by then. */
export async function waitForBrain(ctx: Pick<Ctx, "gbrainHome">, waitMs = 2000): Promise<boolean> {
  const until = Date.now() + waitMs;
  while (isBrainBusy(ctx)) {
    if (Date.now() >= until) return false;
    await Bun.sleep(200);
  }
  return true;
}
