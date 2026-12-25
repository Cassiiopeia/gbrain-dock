// Symlinks and junctions, in one place: is it a link, where it leads, and deleting a tree without going through one.

import { lstatSync, readdirSync, readlinkSync, realpathSync, rmdirSync, rmSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const MAXIMUM_LINK_HOPS = 40;

export const isLink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;

/** The path a link leads to, also one whose target does not exist yet; `path` itself when it is no link. */
export function followLinks(path: string): string {
  let target = path;
  for (let hop = 0; hop < MAXIMUM_LINK_HOPS; hop++) {
    try {
      if (!lstatSync(target).isSymbolicLink()) return target;
    } catch {
      // Nothing there yet: this is the path to create.
      return target;
    }
    try {
      return realpathSync(target);
    } catch {
      // The link points at nothing yet: follow it by hand, from where its folder really is (".." in the
      // link is resolved against that, not against a linked parent's own path)
      target = resolve(realpathSync(dirname(target)), readlinkSync(target));
    }
  }
  throw new Error(`too many links at ${path}`);
}

/** Deletes a tree without ever going through a link or junction in it: each link is removed before its folder. */
export function removeKeepingLinkTargets(path: string): void {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return;
  if (entry.isSymbolicLink()) return unlinkSync(path);
  if (!entry.isDirectory()) return rmSync(path, { force: true });
  for (const name of readdirSync(path)) removeKeepingLinkTargets(join(path, name));
  rmdirSync(path);
}
