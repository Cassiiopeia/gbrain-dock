// One `gbrain-dock serve` per state folder. The lock file <stateDir>\run\serve.lock is created exclusively before anything else
// starts, so two starts that race (a double-click and the sign-in entry, or the update helper and a user) cannot both
// get past the checks that read serve.json and the UI port. A lock left by a process that is gone is taken over.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { uiUrl } from "../core/endpoints.ts";
import { realProcessOps, type ProcessOps } from "./proc.ts";
import { runDir } from "./runtime.ts";

export const serveLockPath = (ctx: Pick<Ctx, "stateDir">) => join(runDir(ctx), "serve.lock");

interface LockRecord {
  pid: number;
  uiPort: number;
  startedAt: string;
}

export interface ServeLock {
  /** Removes the lock when this process still owns it. */
  release(): void;
}

function readLock(path: string): LockRecord | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<LockRecord>;
    return Number.isInteger(value.pid) ? { pid: value.pid as number, uiPort: Number(value.uiPort), startedAt: String(value.startedAt ?? "") } : null;
  } catch {
    // A missing or half-written file is not a live owner.
    return null;
  }
}

/** True when the lock's pid is a running gbrain-dock serve (a reused pid of another program does not count). */
async function isLiveServe(proc: ProcessOps, pid: number): Promise<boolean> {
  if (!proc.isAlive(pid)) return false;
  const cmdline = await proc.commandLine(pid);
  // An unreadable command line (access denied) is treated as live: refusing is the safe answer.
  return cmdline === null || /\bserve\b/.test(cmdline);
}

/** Asks whether a running serve of this home holds the lock (it may not answer yet). A pid's command line is read once. */
export function watchServeLock(ctx: Pick<Ctx, "stateDir">, proc: ProcessOps = realProcessOps): () => Promise<boolean> {
  const checked = new Map<number, boolean>();
  return async () => {
    const owner = readLock(serveLockPath(ctx));
    if (!owner || !proc.isAlive(owner.pid)) return false;
    let isServe = checked.get(owner.pid);
    if (isServe === undefined) checked.set(owner.pid, (isServe = await isLiveServe(proc, owner.pid)));
    return isServe;
  };
}

/** Takes the lock for this process, or throws already_running naming the owner and its web UI. */
export async function acquireServeLock(ctx: Ctx, proc: ProcessOps = realProcessOps): Promise<ServeLock> {
  const path = serveLockPath(ctx);
  mkdirSync(runDir(ctx), { recursive: true });
  const record: LockRecord = { pid: process.pid, uiPort: ctx.config.uiPort, startedAt: ctx.now().toISOString() };
  const lock: ServeLock = { release: () => (readLock(path)?.pid === process.pid ? rmSync(path, { force: true }) : undefined) };
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      writeFileSync(path, JSON.stringify(record), { flag: "wx" });
      return lock;
    } catch (e) {
      // EEXIST means another process holds the lock: it is examined below; any other error is real.
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const owner = readLock(path);
    if (owner && owner.pid === process.pid) {
      // This process started a supervisor earlier (tests, a second start in one process): keep its lock.
      writeFileSync(path, JSON.stringify(record));
      return lock;
    }
    if (owner && (await isLiveServe(proc, owner.pid))) {
      const port = Number.isInteger(owner.uiPort) && owner.uiPort > 0 ? owner.uiPort : ctx.config.uiPort;
      throw new DockError("already_running", `gbrain-dock serve is already running for this home (pid ${owner.pid}); not starting a second one. Its web UI is ${uiUrl(port)}`, "open that address (or double-click gbrain-dock.exe to show the window), or stop it with: gbrain-dock serve --stop");
    }
    // The owner is gone: remove its lock only if nobody replaced it in the meantime, then try again.
    const current = readLock(path);
    if (!current || current.pid === owner?.pid) rmSync(path, { force: true });
  }
  throw new DockError("already_running", "another gbrain-dock serve is starting for this home right now", "wait a moment, then run: gbrain-dock serve --status");
}
