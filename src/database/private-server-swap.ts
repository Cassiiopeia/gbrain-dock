// The switch after a restore built beside a damaged database: a journal first, then renames only.
// A start that finds the journal finishes it, so a cut-off switch never shows a half-made or empty brain.

import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { makeAppLog } from "../core/app-log.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";

/** The files were not reached (held, protected, failing disk): says nothing about what is in them, so it always wins. */
export const CANNOT_BE_READ =
  /cannot be read|operation not permitted|permission denied|access is denied|input\/output error|I\/O error|resource busy|resource temporarily unavailable|sharing violation|used by another process|too many open files|read-only file system|\b(EPERM|EACCES|EBUSY|EIO|EMFILE|ENFILE|EAGAIN)\b/i;
/** Other reasons that leave the data as it is, whatever else the log says. */
// "incompatible": the folder is whole and made by another PostgreSQL version
const NOT_DAMAGE = /database files are incompatible|initialized by PostgreSQL version|invalid permissions|no space left|address already in use|lock file|another server|another GBrain-Dock command|program is gone|secret store/i;
/** Only what shows the content itself is broken or a file is not there. Anything not listed is not damage. */
export const DAMAGED_DATABASE =
  /pg_control\\?"?: No such file or directory|could not locate a valid checkpoint|invalid (primary |secondary )?checkpoint|incorrect checksum in control file|control file contains invalid|PG_VERSION is missing|PG_VERSION\\?"? (is missing|does not contain valid data)|read (only )?\d+ of \d+|invalid page (in block|header)/i;

export const isDamagedDatabase = (message: string): boolean => DAMAGED_DATABASE.test(message) && !CANNOT_BE_READ.test(message) && !NOT_DAMAGE.test(message);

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

export const hasCutSwap = (ctx: Ctx) => existsSync(journalPath(ctx));

const unreadableSwapMessage = (ctx: Ctx) => m("rare.restoreSwapUnreadable", { file: journalPath(ctx) });

/** Why the server stays off while a switch is not finished; null when there is none. */
export function cutSwapHold(ctx: Ctx): Error | null {
  if (!hasCutSwap(ctx)) return null;
  return new Error(readJsonObject(journalPath(ctx)).state === "ok" ? m("rare.restoreUnfinished") : unreadableSwapMessage(ctx));
}

/** Finishes a switch the journal records, under the database lock only; false when there is none. Only checked copies are ever staged in it. */
export function finishSwap(ctx: Ctx): boolean {
  const read = readJsonObject(journalPath(ctx));
  if (read.state === "missing") return false;
  // Never taken as nothing to do: a set-up would make an empty database where a folder is mid-switch
  if (read.state !== "ok") throw new Error(unreadableSwapMessage(ctx));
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
