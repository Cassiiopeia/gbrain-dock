// The gbrain commands Dock is running right now, one file each. A killed Dock leaves its children running and
// they keep writing to the brain: the next start uses these files to end them before anything else opens it.

import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "./context.ts";
import { writeTextAtomic } from "./fsutil.ts";

export interface GbrainRunRecord {
  pid: number;
  /** The Dock process that started it. */
  ownerPid: number;
  /** cli.ts it runs, to tell it from a later process that reuses the pid. */
  cli: string;
}

const runsDir = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "gbrain-runs");
const runFile = (ctx: Pick<Ctx, "stateDir">, pid: number) => join(runsDir(ctx), `${pid}.json`);

export function recordGbrainRun(ctx: Pick<Ctx, "stateDir">, pid: number, cli: string): void {
  mkdirSync(runsDir(ctx), { recursive: true });
  writeTextAtomic(runFile(ctx, pid), JSON.stringify({ pid, ownerPid: process.pid, cli } satisfies GbrainRunRecord));
}

export function forgetGbrainRun(ctx: Pick<Ctx, "stateDir">, pid: number): void {
  rmSync(runFile(ctx, pid), { force: true });
}

export function listGbrainRuns(ctx: Pick<Ctx, "stateDir">): GbrainRunRecord[] {
  let names: string[];
  try {
    names = readdirSync(runsDir(ctx)).filter((name) => name.endsWith(".json"));
  } catch {
    return []; // no folder yet: nothing was ever run
  }
  return names.map((name) => JSON.parse(readFileSync(join(runsDir(ctx), name), "utf8")) as GbrainRunRecord);
}
