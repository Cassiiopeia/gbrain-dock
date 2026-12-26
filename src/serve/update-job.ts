// Files of a running self update, all under <stateDir>\run. The supervisor writes the job and the "updating" flag,
// the helper (`gbrain-dock update-run`, started from the previous version) carries the job out and writes the result.
//   update-job.json     what the helper has to do (removed when it is done)
//   updating            exists while an update runs: the progress window closes when it disappears
//   update-result.json  how the last update ended; read by the next supervisor and by `gbrain-dock update --apply`

import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import type { ReleaseMarker } from "../core/update.ts";
import { runDir } from "./runtime.ts";
import type { Why } from "../core/reason-codes.ts";

export type UpdateMode = "update" | "rollback";

export interface UpdateJob {
  mode: UpdateMode;
  startedAt: string;
  /** The supervisor that is stopping; the helper starts the new gbrain-dock once it is gone. */
  oldPid: number;
  fromVersion: string;
  /** The version the new engine must report on /status. */
  targetVersion: string;
  /** Command line that starts the new supervisor exactly like the old one was started. */
  relaunch: string[];
  /** Engine API port of the old supervisor (the new one normally uses the same). */
  uiPort: number;
  /** gbrain-dock.release.json before the swap, put back when the update is undone. */
  markerBefore: ReleaseMarker | null;
  /** The gbrain server was running before the update: the new gbrain-dock must bring it up too (otherwise only its engine must answer). */
  serverWasRunning: boolean;
  /** The management window was open and is shown again once the new gbrain-dock answers. */
  reopenWindow: boolean;
  /** macOS: the app that was exchanged and where the previous one waits. */
  macApp?: { appPath: string; previousPath: string };
  stopTimeoutMs: number;
  /** gbrain-dock.log id of this update, continued by the helper */
  logId?: string;
  startTimeoutMs: number;
}

export type UpdateOutcome = "updated" | "rolled_back" | "failed";

export interface UpdateResultRecord {
  outcome: UpdateOutcome;
  mode: UpdateMode;
  fromVersion: string;
  targetVersion: string;
  /** Version the engine reports after the update (target, or the old one after an undo); null when nothing answered. */
  runningVersion: string | null;
  startedAt: string;
  finishedAt: string;
  error: string | null;
  /** `error` as a code the screen says; absent for an error that has none. */
  errorWhy?: Why;
  /** One timestamped line per step the helper took. */
  steps: string[];
}

export interface UpdatingFlag {
  phase: string;
  message: string;
  target: string;
  startedAt: string;
}

type RunCtx = Pick<Ctx, "stateDir">;

export const updateJobPath = (ctx: RunCtx) => join(runDir(ctx), "update-job.json");
export const updateResultPath = (ctx: RunCtx) => join(runDir(ctx), "update-result.json");
export const updatingFlagPath = (ctx: RunCtx) => join(runDir(ctx), "updating");

export function writeUpdateJob(ctx: RunCtx, job: UpdateJob): void {
  mkdirSync(runDir(ctx), { recursive: true });
  writeJsonAtomic(updateJobPath(ctx), job);
}

export function readUpdateJob(path: string): UpdateJob | null {
  const read = readJsonObject(path);
  if (read.state !== "ok") return null;
  const job = read.value as Partial<UpdateJob>;
  const isValid = (job.mode === "update" || job.mode === "rollback") && typeof job.oldPid === "number" && typeof job.targetVersion === "string" && Array.isArray(job.relaunch) && job.relaunch.length > 0;
  return isValid ? (job as UpdateJob) : null;
}

export function readUpdateResult(ctx: RunCtx): UpdateResultRecord | null {
  const read = readJsonObject(updateResultPath(ctx));
  if (read.state !== "ok" || typeof read.value.outcome !== "string") return null;
  return read.value as unknown as UpdateResultRecord;
}

export function writeUpdateResult(ctx: RunCtx, result: UpdateResultRecord): void {
  mkdirSync(runDir(ctx), { recursive: true });
  writeJsonAtomic(updateResultPath(ctx), result);
}

export function writeUpdatingFlag(ctx: RunCtx, flag: UpdatingFlag): void {
  mkdirSync(runDir(ctx), { recursive: true });
  writeJsonAtomic(updatingFlagPath(ctx), flag);
}

export function readUpdatingFlag(ctx: RunCtx): UpdatingFlag | null {
  const read = readJsonObject(updatingFlagPath(ctx));
  if (read.state !== "ok" || typeof read.value.phase !== "string") return null;
  return read.value as unknown as UpdatingFlag;
}

export function clearUpdatingFlag(ctx: RunCtx): void {
  rmSync(updatingFlagPath(ctx), { force: true });
}

export function hasUpdateJob(ctx: RunCtx): boolean {
  return existsSync(updateJobPath(ctx));
}

/** An update takes minutes; files this old were left by a crash or a power loss and would block every later update. */
const STALE_UPDATE_MS = 20 * 60_000;

/** True when the job and flag files that exist are all stale (nothing to be stale is not stale). */
export function isUpdateStateStale(ctx: RunCtx, now: number = Date.now()): boolean {
  const files = [updateJobPath(ctx), updatingFlagPath(ctx)].filter((file) => existsSync(file));
  return files.length > 0 && files.every((file) => now - statSync(file).mtimeMs >= STALE_UPDATE_MS);
}

/** Removes the job and the "updating" flag when all that exist are stale; true when something was removed. */
export function clearStaleUpdateState(ctx: RunCtx, now: number = Date.now()): boolean {
  if (!isUpdateStateStale(ctx, now)) return false;
  for (const file of [updateJobPath(ctx), updatingFlagPath(ctx)]) rmSync(file, { force: true });
  return true;
}
