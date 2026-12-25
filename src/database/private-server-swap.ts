// The switch after a restore built beside a damaged database: a journal first, then renames only.
// A start that finds the journal finishes it, so a cut-off switch never shows a half-made or empty brain.

import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { makeAppLog } from "../core/app-log.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";

/** Words PostgreSQL uses for a data folder that is itself broken. */
export const DAMAGED_DATABASE = /could not find the database system|could not locate a valid checkpoint|invalid (primary |secondary )?checkpoint|pg_control|PG_VERSION is missing|database files are incompatible|could not read (file|block)|PANIC/i;
/** Reasons that leave the data as it is, whatever else the log says. */
const NOT_DAMAGE = /permission denied|invalid permissions|no space left|address already in use|lock file|another server|another GBrain-Dock command|program is gone|secret store/i;

export const isDamagedDatabase = (message: string): boolean => DAMAGED_DATABASE.test(message) && !NOT_DAMAGE.test(message);

export interface SwapPlan {
  data: string;
  dataStage: string;
  dataKept: string;
  brain: string;
  brainStage: string;
  brainAside: string;
}

const journalPath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "restore-swap.json");

/** One folder: what is in use moves aside, the staged one takes its place. Safe to run again after a cut. */
function swapFolder(live: string, stage: string, aside: string): void {
  if (!existsSync(stage)) return;
  if (existsSync(live)) renameSync(live, aside);
  renameSync(stage, live);
}

/** Finishes a switch the journal records; false when there is none. Only checked copies are ever staged in it. */
export function finishSwap(ctx: Ctx): boolean {
  const read = readJsonObject(journalPath(ctx));
  if (read.state !== "ok") return false;
  const plan = read.value as unknown as SwapPlan;
  swapFolder(plan.data, plan.dataStage, plan.dataKept);
  swapFolder(plan.brain, plan.brainStage, plan.brainAside);
  rmSync(journalPath(ctx), { force: true });
  makeAppLog(ctx).info("database", `restored folders are in place; the earlier ones are at ${plan.dataKept} and ${plan.brainAside}`);
  return true;
}

export function switchFolders(ctx: Ctx, plan: SwapPlan): void {
  writeJsonAtomic(journalPath(ctx), plan);
  finishSwap(ctx);
}
