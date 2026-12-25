// A brain folder that is a link (~/.gbrain pointing at another folder or disk): a restore replaces what is in the
// folder it points at and the link stays. Also finds a brain an earlier restore split between the two places.

import { accessSync, constants, existsSync, lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { listAsideFolders, REPLACED_MARK } from "../database/aside-folder.ts";
import { brainDir } from "./brain.ts";
import type { Ctx } from "./context.ts";

export type LinkedBrainProblem = "missing" | "notWritable";

export type BrainFolderToReplace = { folder: string; problem: null } | { folder: string; problem: LinkedBrainProblem; target: string };

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;

/** The folder a restore renames and fills; `problem` says why it must change nothing. */
export function brainFolderToReplace(ctx: Pick<Ctx, "gbrainHome">): BrainFolderToReplace {
  const brain = brainDir(ctx);
  if (!isLink(brain)) return { folder: brain, problem: null };
  if (!existsSync(brain)) return { folder: brain, problem: "missing", target: resolve(dirname(brain), readlinkSync(brain)) };
  const target = realpathSync(brain);
  try {
    accessSync(target, constants.W_OK);
    // The old folder is renamed beside itself, so its parent has to take new names
    accessSync(dirname(target), constants.W_OK);
  } catch {
    return { folder: brain, problem: "notWritable", target };
  }
  // The top folder of a disk cannot be renamed
  if (statSync(target).dev !== statSync(dirname(target)).dev) return { folder: brain, problem: "notWritable", target };
  return { folder: target, problem: null };
}

export const linkedBrainMessage = (brain: string, problem: LinkedBrainProblem, target: string): string =>
  problem === "missing"
    ? `${brain} links to ${target}, which is not there; connect that disk and try again (nothing was changed)`
    : `${brain} links to ${target}, which cannot be replaced (no write permission, or it is the top folder of a disk); nothing was changed`;

export interface SplitBrain {
  /** Holds the database: what is searched */
  databaseFolder: string;
  /** The folder the link pointed at: Markdown files of pages saved since can still be written there */
  pagesFolder: string;
}

/** An earlier restore renamed the link aside and put a plain folder in its place; null when that did not happen. */
export function findSplitBrain(ctx: Pick<Ctx, "gbrainHome">): SplitBrain | null {
  const brain = brainDir(ctx);
  if (!existsSync(brain) || isLink(brain)) return null;
  const setAsideLink = listAsideFolders(brain).find((aside) => aside.path.startsWith(`${brain}${REPLACED_MARK}`) && isLink(aside.path));
  if (!setAsideLink) return null;
  const target = resolve(dirname(brain), readlinkSync(setAsideLink.path));
  const pagesFolder = join(target, "content");
  // A target that is there without any pages folder was never written to by gbrain
  if (existsSync(target) && !existsSync(pagesFolder)) return null;
  return { databaseFolder: brain, pagesFolder };
}
