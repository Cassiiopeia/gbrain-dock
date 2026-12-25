// A brain is removed or left whole. Before anything of it is copied or deleted, each brain folder takes another name in
// one rename: Windows refuses that while any program has a file or its current folder inside, and then nothing has changed.

import { existsSync, readdirSync, renameSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { DockError } from "../core/contract.ts";
import { fileHolders } from "../core/file-holders.ts";
import { m } from "../core/i18n.ts";

/** Moved aside while it is copied: put back right after, or at the next start when the program was cut off there. */
const COPYING_SUFFIX = ".gbrain-dock-copying";
/** Moved aside to be deleted: its copy is complete, and it is never put back. */
const DELETING_SUFFIX = ".gbrain-dock-deleting";

export interface MovedBrains {
  /** Where each folder is now, by the name it had. */
  at: (dir: string) => string;
  /** The new names, in the order given. */
  moved: string[];
  putBack: () => void;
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
    for (const { dir, to } of [...done].reverse()) rename(to, dir);
    done.length = 0;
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

/** At a start: a brain folder left under its copying name by a cut uninstall gets its name back. Returns those put back. */
export function putBackCopiedBrains(parents: string[]): string[] {
  const back: string[] = [];
  for (const parent of new Set(parents)) {
    if (!existsSync(parent)) continue;
    for (const name of readdirSync(parent)) {
      const at = name.lastIndexOf(COPYING_SUFFIX);
      if (at <= 0) continue;
      const original = join(parent, name.slice(0, at));
      if (existsSync(original)) continue;
      try {
        renameSync(join(parent, name), original);
        back.push(original);
      } catch {
        // In use, by an uninstall that is copying it right now: it gives the name back itself
      }
    }
  }
  return back;
}

