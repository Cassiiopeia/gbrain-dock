// A brain folder that is a link (~/.gbrain pointing at another folder or disk): a restore replaces what is in the
// folder it points at and the link stays. Also finds a brain an earlier restore split between the two places.

import { accessSync, constants, existsSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { listAsideFolders, REPLACED_MARK } from "../database/aside-folder.ts";
import { brainDir } from "./brain.ts";
import type { Ctx } from "./context.ts";
import { followLinks, isLink } from "./links.ts";

export type LinkedBrainProblem = "missing" | "notWritable";

/** `link`: the link that stops it, the brain folder's own or one above it. */
export type BrainFolderToReplace = { folder: string; problem: null } | { folder: string; problem: LinkedBrainProblem; link: string; target: string };

/** Where a backup is copied before it takes the live path; a copy left by a cut restore is made again. */
export const incomingPath = (live: string) => `${live}.gbrain-dock-incoming`;

/** The folder a restore renames and fills; `problem` says why it must change nothing. */
export const brainFolderToReplace = (ctx: Pick<Ctx, "gbrainHome">): BrainFolderToReplace => folderToReplace(brainDir(ctx));

/** The same for a brain folder named by its path (the one a backup was taken from). */
export function folderToReplace(brain: string): BrainFolderToReplace {
  // A link above the brain folder that leads nowhere (~/.gbrain's parent on an unplugged disk)
  for (let parent = dirname(brain); parent !== dirname(parent); parent = dirname(parent))
    if (isLink(parent) && !existsSync(parent)) return { folder: brain, problem: "missing", link: parent, target: linkTargetOf(parent) };
  if (!isLink(brain)) return { folder: brain, problem: null };
  if (!existsSync(brain)) {
    const target = linkTargetOf(brain);
    // Also missing when a restore was cut between its two moves: then the copy it was bringing in is beside it
    return existsSync(incomingPath(target)) ? { folder: target, problem: null } : { folder: brain, problem: "missing", link: brain, target };
  }
  const target = realpathSync(brain);
  try {
    accessSync(target, constants.W_OK);
    // The old folder is renamed beside itself, so its parent has to take new names
    accessSync(dirname(target), constants.W_OK);
  } catch {
    return { folder: brain, problem: "notWritable", link: brain, target };
  }
  // The top folder of a disk cannot be renamed
  if (statSync(target).dev !== statSync(dirname(target)).dev) return { folder: brain, problem: "notWritable", link: brain, target };
  return { folder: target, problem: null };
}

/** Where a link leads, for one that may lead nowhere; a loop answers with what the link says. */
export function linkTargetOf(link: string): string {
  try {
    return followLinks(link);
  } catch {
    return readlinkSync(link);
  }
}

export const linkedBrainMessage = (brain: string, problem: LinkedBrainProblem, target: string): string =>
  problem === "missing"
    ? `${brain} links to ${target}, which is not there; connect that disk, or make an empty folder there if it was deleted for good, then try again (nothing was changed)`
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
  const target = linkTargetOf(setAsideLink.path);
  const pagesFolder = join(target, "content");
  // A target that is there without any pages folder was never written to by gbrain
  if (existsSync(target) && !existsSync(pagesFolder)) return null;
  return { databaseFolder: brain, pagesFolder };
}

/** A restore that changes nothing because of the link; what stops it is the person's to clear. */
export class LinkedBrainError extends Error {
  readonly problem: LinkedBrainProblem;
  constructor(problem: LinkedBrainProblem, link: string, target: string) {
    super(linkedBrainMessage(link, problem, target));
    this.problem = problem;
  }
}

/** Why the linked brain cannot be replaced right now; null when it can. */
export function linkedBrainTrouble(brain: string): LinkedBrainError | null {
  const replaced = folderToReplace(brain);
  return replaced.problem ? new LinkedBrainError(replaced.problem, replaced.link, replaced.target) : null;
}
