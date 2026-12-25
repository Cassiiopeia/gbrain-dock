// A brain is removed or left whole. Before anything of it is copied or deleted, each brain folder takes another name in
// one rename: Windows refuses that while any program has a file or its current folder inside, and then nothing has changed.

import { existsSync, readdirSync, renameSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { DockError } from "../core/contract.ts";
import { fileHolders } from "../core/file-holders.ts";
import { m } from "../core/i18n.ts";
import { replacedFolderPath } from "../database/aside-folder.ts";

/** Moved aside while it is copied: put back right after, or at the next start when the program was cut off there. */
const COPYING_SUFFIX = ".gbrain-dock-copying";
/** Moved aside to be deleted: its copy is complete, and it is never put back. */
const DELETING_SUFFIX = ".gbrain-dock-deleting";

export interface MovedBrains {
  /** Where each folder is now, by the name it had. */
  at: (dir: string) => string;
  /** The new names, in the order given. */
  moved: string[];
  /** Gives the names back; returns the folders programs had made under those names meanwhile. */
  putBack: () => AppearedFolder[];
}

/** A folder a program made under a brain's name while the brain was aside, and where it was set aside. */
export interface AppearedFolder {
  dir: string;
  setAside: string;
}

/** The brain that could not take its name back: a program holds the folder made in its place. */
const notBackMessage = (dir: string, at: string) => m("uninstall.error.brainNotBack", { dir, at });

/** Renames `from` back to `dir`. A folder made there meanwhile is moved beside it, never deleted. */
function giveNameBack(from: string, dir: string, rename: typeof renameSync): AppearedFolder | null {
  // Already given back, by a start that ran meanwhile: what is at the name is the brain itself
  if (!existsSync(from)) return null;
  let appeared: AppearedFolder | null = null;
  try {
    if (existsSync(dir)) {
      appeared = { dir, setAside: replacedFolderPath(dir, new Date()) };
      rename(dir, appeared.setAside);
    }
    rename(from, dir);
  } catch {
    throw new DockError("brain_in_use", notBackMessage(dir, from), m("uninstall.error.brainHeldHint"));
  }
  return appeared;
}

const isInside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path !== "" && !path.startsWith("..") && !isAbsolute(path);
};

async function heldMessage(dir: string): Promise<DockError> {
  const holders = await fileHolders([dir]);
  const who = holders.length ? m("uninstall.error.heldBy", { names: holders.join(", ") }) : m("uninstall.error.holderUnknown");
  return new DockError("brain_in_use", m("uninstall.error.brainHeld", { dir, who }), m("uninstall.error.brainHeldHint"));
}

/** Renames every brain folder, all or none: a folder that is held puts the ones already renamed back and throws. */
export async function moveBrainsAside(dirs: string[], purpose: "copying" | "deleting", rename: typeof renameSync = renameSync): Promise<MovedBrains> {
  const suffix = purpose === "copying" ? COPYING_SUFFIX : DELETING_SUFFIX;
  // A folder inside another one listed moves with it
  const outer = dirs.filter((dir) => existsSync(dir) && !dirs.some((other) => isInside(other, dir)));
  const done: { dir: string; to: string }[] = [];
  const putBack = () => {
    const appeared = [...done].reverse().flatMap(({ dir, to }) => giveNameBack(to, dir, rename) ?? []);
    done.length = 0;
    return appeared;
  };
  for (const dir of outer) {
    let to = `${dir}${suffix}`;
    for (let i = 2; existsSync(to); i++) to = `${dir}${suffix}-${i}`;
    try {
      rename(dir, to);
    } catch {
      // Held by a program: the folders already renamed get their names back and the holder is named
      putBack();
      throw await heldMessage(dir);
    }
    done.push({ dir, to });
  }
  const at = (path: string) => {
    for (const { dir, to } of done) if (path === dir || isInside(dir, path)) return join(to, relative(dir, path));
    return path;
  };
  return { at, moved: done.map((entry) => entry.to), putBack };
}

/** Brain folders still under their copying name, with the name each had; one per name. */
function copyingFolders(parents: string[]): { at: string; dir: string }[] {
  const found = new Map<string, string>();
  for (const parent of new Set(parents)) {
    if (!existsSync(parent)) continue;
    for (const name of readdirSync(parent).sort()) {
      const end = name.lastIndexOf(COPYING_SUFFIX);
      if (end <= 0) continue;
      const dir = join(parent, name.slice(0, end));
      if (!found.has(dir)) found.set(dir, join(parent, name));
    }
  }
  return [...found].map(([dir, at]) => ({ at, dir }));
}

/** At a start: a brain folder left under its copying name by a cut uninstall gets its name back. */
export function putBackCopiedBrains(parents: string[], rename: typeof renameSync = renameSync): { dir: string; setAside: string | null }[] {
  const back: { dir: string; setAside: string | null }[] = [];
  for (const { at, dir } of copyingFolders(parents)) {
    try {
      back.push({ dir, setAside: giveNameBack(at, dir, rename)?.setAside ?? null });
    } catch {
      // In use (by an uninstall copying it now, or the folder made in its place): strandedBrainReason says so
    }
  }
  return back;
}

/** Why the server stays off: a brain is aside and something else sits under its name. */
export function strandedBrainReason(parents: string[]): string | null {
  const stranded = copyingFolders(parents).find((entry) => existsSync(entry.dir));
  return stranded ? notBackMessage(stranded.dir, stranded.at) : null;
}
