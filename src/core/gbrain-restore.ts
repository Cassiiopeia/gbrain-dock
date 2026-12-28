// Putting a backup back without ever holding the only good copy in a place that gets deleted:
// copy the backup beside the live folder > set the live folder aside > rename the copy into its place > read the brain >
// only then delete the set-aside copy. The live path never holds a half copy.
// Any failure before the read check puts the set-aside copy back. The backup folder is removed by the caller
// (discardBackup) once the whole job is done.

import { countCopyPages, countPagesInPlace } from "../backup/open-copy.ts";
import { databaseOutside, missingDatabaseFile } from "./brain-database.ts";
import { m } from "./i18n.ts";
import { cpSync, existsSync, mkdirSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { inspectBrain } from "./brain.ts";
import { describeRebind, rebindRelocatedSources } from "./brain-rebind.ts";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { readJsonObject, stamp, writeJsonAtomic } from "./fsutil.ts";
import { hasBrainCopy, moveDir, type GbrainBackup } from "./gbrain-backup.ts";
import { makeGbrainRunner, type GbrainRunner } from "./gbrain.ts";
import { folderToReplace, incomingPath, LinkedBrainError } from "./linked-brain.ts";
import { listAsideFolders } from "../database/aside-folder.ts";
import { isLink } from "./links.ts";

export interface RestoreOptions {
  gbrain?: GbrainRunner;
  /** A runner for another brain folder: how the copy is counted before anything moves. */
  runnerFor?: (ctx: Ctx) => GbrainRunner;
  move?: (from: string, to: string) => Promise<void>;
  copy?: (from: string, to: string) => void;
  remove?: (path: string) => void;
  /** Given: the replaced brain folder is not deleted, and this is told where it is. */
  onReplacedBrainKept?: (path: string) => void;
  /** Told where the replaced brain is when the pages could not be compared: it stays then, whoever restores. */
  onNotCompared?: (replacedBrain: string) => void;
}

/** Copy a folder as it is: relative links stay relative, so nothing points back into the source. */
export const copyDir = (from: string, to: string): void => cpSync(from, to, { recursive: true, verbatimSymlinks: true });

const removeDir = (path: string): void => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/** A folder that holds a brain: config.json with an engine, and the database where the engine keeps one on disk. */
export function isUsableBrain(dir: string): boolean {
  const config = readJsonObject(join(dir, "config.json"));
  if (config.state !== "ok" || typeof config.value.engine !== "string") return false;
  if (config.value.engine !== "pglite" || existsSync(join(dir, "brain.pglite"))) return true;
  // A database kept outside the brain folder
  const database = typeof config.value.database_path === "string" ? resolve(config.value.database_path) : null;
  return !!database && !database.startsWith(resolve(dir) + sep) && existsSync(database);
}

/** Opens the brain and reads from it. The files are checked first: gbrain creates an empty database over a missing one. */
export async function canReadBrain(ctx: Ctx, gbrain: GbrainRunner): Promise<boolean> {
  if (!inspectBrain(ctx).initialized || !gbrain.locate()) return false;
  try {
    return (await gbrain.run(["list", "--limit", "1"], { timeoutMs: 300_000 })).exitCode === 0;
  } catch {
    // A runner that cannot start gbrain cannot read the brain.
    return false;
  }
}

const disposablePath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "disposable-copies.json");

export function disposableCopies(ctx: Pick<Ctx, "stateDir">): string[] {
  const read = readJsonObject(disposablePath(ctx));
  return read.state === "ok" && Array.isArray(read.value.paths) ? read.value.paths.filter((p): p is string => typeof p === "string") : [];
}

/** Delete a copy that is no longer needed; one that cannot be deleted now is listed for the next start. Never throws. */
export function discardCopy(ctx: Pick<Ctx, "stateDir">, path: string, remove: (path: string) => void = removeDir): boolean {
  try {
    remove(path);
    return true;
  } catch {
    // Held by another program (Windows) or not deletable: try again at the next start.
    writeJsonAtomic(disposablePath(ctx), { paths: [...new Set([...disposableCopies(ctx), path])] });
    return false;
  }
}

/** At start: delete the listed copies, only while a brain is in place. Folders nobody listed are never touched. */
export function removeDisposableCopies(ctx: Ctx, remove: (path: string) => void = removeDir): string[] {
  const listed = disposableCopies(ctx);
  if (!listed.length || !inspectBrain(ctx).initialized) return [];
  const kept: string[] = [];
  const removed: string[] = [];
  for (const path of listed) {
    try {
      remove(path);
      removed.push(path);
    } catch {
      // Still not deletable: stays listed.
      kept.push(path);
    }
  }
  writeJsonAtomic(disposablePath(ctx), { paths: kept });
  return removed;
}

function freeAsideName(ctx: Ctx, path: string): string {
  const base = `${path}.gbrain-dock-replaced-${stamp(ctx.now())}`;
  let name = base;
  for (let i = 2; existsSync(name); i++) name = `${base}-${i}`;
  return name;
}

const isEmptyFolder = (path: string) => existsSync(path) && readdirSync(path).length === 0;

interface Swap {
  live: string;
  /** Where the live folder went; null when there was none. */
  aside: string | null;
}

/** Put the set-aside folders back; returns what could not be undone. */
async function undoSwaps(swaps: Swap[], move: (from: string, to: string) => Promise<void>, remove: (path: string) => void): Promise<string[]> {
  const left: string[] = [];
  for (const { live, aside } of [...swaps].reverse()) {
    try {
      // What sits at `live` is a copy of the backup, which is still whole.
      if (existsSync(live)) remove(live);
      if (aside) await move(aside, live);
    } catch (e) {
      // Reported with the original failure; the other folders are still put back
      left.push(`${aside ?? live} stays where it is (${errorMessage(e)})`);
    }
  }
  return left;
}

/**
 * Put a backup back: package and brain together or neither. The server must be stopped. The backup is only copied from
 * and stays. Throws with the earlier folders back in place when the copy, the read check or the page count fails; a copy with an incomplete database is refused before anything moves.
 */
export async function restoreBackup(ctx: Ctx, backup: GbrainBackup, opts: RestoreOptions = {}): Promise<string | null> {
  const { manifest, dir } = backup;
  const move = opts.move ?? moveDir;
  const copy = opts.copy ?? copyDir;
  const remove = opts.remove ?? removeDir;
  const gbrain = opts.gbrain ?? makeGbrainRunner(ctx);
  // A backup of 0.16.2 may have lost its package folder to a half-done restore: the installed one stays then.
  const isPackageIncluded = existsSync(join(dir, "package"));
  const isBrainIncluded = hasBrainCopy(join(dir, "brain"));
  // Resolved before anything moves: a linked brain is replaced where it really is, or nothing is
  const replaced = isBrainIncluded ? folderToReplace(manifest.brainDir) : null;
  if (replaced?.problem) throw new LinkedBrainError(replaced.problem, replaced.link, replaced.target);
  // Refused before anything moves: gbrain would make an empty database over an incomplete copy
  const brainCopy = join(dir, "brain");
  const copyConfig = readJsonObject(join(brainCopy, "config.json"));
  // A database kept outside the brain folder is not part of the copy: nothing to check or count in the folder
  // (a linked brain's settings may name the folder by the link or by where it really is)
  const isBuiltInCopy = copyConfig.state === "ok" && copyConfig.value.engine === "pglite" && existsSync(join(brainCopy, "brain.pglite")) && !(databaseOutside(manifest.brainDir, copyConfig.value) && databaseOutside(replaced?.folder ?? manifest.brainDir, copyConfig.value));
  const missing = isBuiltInCopy ? missingDatabaseFile(brainCopy) : null;
  if (missing) throw new Error(m("brain.restore.databaseIncomplete", { from: brainCopy, missing }));
  let expected = isBuiltInCopy ? await countCopyPages(ctx, brainCopy, opts.runnerFor ?? makeGbrainRunner) : null;
  const brainLive = replaced?.folder ?? manifest.brainDir;
  const parts = [
    ...(isPackageIncluded ? [{ source: join(dir, "package"), live: manifest.globalDir }] : []),
    ...(isBrainIncluded ? [{ source: join(dir, "brain"), live: brainLive }] : []),
  ];
  if (!parts.length) throw new Error(m("rare.emptyBackup", { dir }));
  const swaps: Swap[] = [];
  let isCompared = !isBuiltInCopy;
  // A linked brain without its folder was cut off by an earlier restore (folderToReplace refuses every other missing
  // one); an empty folder is what a failed retry of it, or the person, left there
  const wasCutBefore = isBrainIncluded && isLink(manifest.brainDir) && (!existsSync(brainLive) || isEmptyFolder(brainLive));
  try {
    // Copy beside, set aside, rename into place
    for (const { source, live } of parts) {
      const incoming = incomingPath(live);
      if (existsSync(incoming)) remove(incoming);
      copy(source, incoming);
      // Nothing in it to keep: set aside, it would be named as the replaced brain
      if (live === brainLive && isEmptyFolder(live)) rmdirSync(live);
      const aside = existsSync(live) ? freeAsideName(ctx, live) : null;
      if (aside) await move(live, aside);
      swaps.push({ live, aside });
      await move(incoming, live);
    }
    // Read check
    if (isBrainIncluded && !(await canReadBrain(ctx, gbrain))) throw new Error(m("rare.restoredUnreadable"));
    // The gbrain of a failed update may be missing or not answer: the one just put back can count its own brain
    if (isBuiltInCopy && expected === null) expected = await countCopyPages(ctx, brainCopy, opts.runnerFor ?? makeGbrainRunner);
    const found = expected === null ? null : await countPagesInPlace(gbrain);
    // The two counts come from two gbrain versions: they may differ or the older one may not answer. Only pages that
    // were there and are all gone refuse the way back
    if (expected !== null && expected > 0 && found === 0) throw new Error(m("brain.restore.countMismatch", { expected: String(expected), found: "0" }));
    if (expected !== null && found !== null) isCompared = true;
  } catch (e) {
    // Back to the folders as they were; the reason is rethrown with what could not be undone
    const left = await undoSwaps(swaps, move, remove);
    for (const { live } of parts) if (existsSync(incomingPath(live))) discardCopy(ctx, incomingPath(live), remove);
    // With the incoming copy gone the link would lead nowhere and every later restore would be refused as "not there"
    if (wasCutBefore && !existsSync(brainLive)) {
      // The disk may have gone out meanwhile: what stopped the restore is still what gets said
      try {
        mkdirSync(brainLive);
      } catch (again) {
        // Added to what could not be undone, and the first error is the one thrown
        left.push(`${brainLive} could not be made again (${errorMessage(again)})`);
      }
    }
    throw new Error([errorMessage(e), ...left].join("; "), { cause: e });
  }
  // Verified: the set-aside copies can go, except a brain the caller keeps or one the restored brain was not compared with
  for (const { live, aside } of swaps) {
    if (!aside) continue;
    if (live === brainLive && !isCompared) opts.onNotCompared?.(aside);
    if (live === brainLive && (opts.onReplacedBrainKept || !isCompared)) opts.onReplacedBrainKept?.(aside);
    else discardCopy(ctx, aside, remove);
  }
  // The brain the cut restore set aside stays; said here too, since this run had nothing to set aside
  const cutAside = wasCutBefore ? listAsideFolders(brainLive)[0] : undefined;
  if (cutAside) opts.onReplacedBrainKept?.(cutAside.path);
  // The restored brain is a copy: its source checkouts are new directories, which gbrain refuses to write until re-stamped.
  return isBrainIncluded ? rebindAfterRestore(gbrain) : null;
}

/** Re-stamps relocated source checkouts after a brain was put back; never throws (the result says what happened). */
export async function rebindAfterRestore(gbrain: GbrainRunner): Promise<string | null> {
  if (!gbrain.locate()) return null;
  try {
    return describeRebind(await rebindRelocatedSources(gbrain));
  } catch (e) {
    // The brain is back either way; a failed re-stamp shows up as recovery_required on the next write.
    return `source re-stamp failed: ${errorMessage(e)}`;
  }
}
