// Source folders that live outside the brain folder carry gbrain's ownership marks for the PostgreSQL brain,
// and gbrain refuses to give a marked folder to another brain. Moving back retires that brain, so the marks are
// set aside for the built-in one and written back when the move is undone.
// gbrain docs/guides/write-refusals.md, "Foreign ownership marker"

import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { writeTextAtomic } from "../core/fsutil.ts";

export interface FolderMark {
  path: string;
  /** null: there was no such file, so undoing removes whatever the new brain wrote */
  content: string | null;
}

/** The path with links resolved; a part that does not exist (yet) keeps its name under the resolved parent. */
export function realPathOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    // Not there: resolve what does exist above it
    const parent = dirname(path);
    return parent === path ? path : join(realPathOf(parent), basename(path));
  }
}

/** Where `path` sits under `parent`, comparing real paths: gbrain records resolved ones, the home may be a link. */
export const pathInside = (parent: string, path: string) => relative(realPathOf(parent), realPathOf(path));

export function isInsideFolder(parent: string, path: string): boolean {
  const rest = pathInside(parent, path);
  // Another drive gives an absolute path, and a folder may itself be named "..notes"
  return !(rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest));
}

export function readFolderMarks(folders: string[]): FolderMark[] {
  return folders.flatMap((folder) =>
    [
      join(folder, ".gbrain-owner.json"),
      join(folder, ".gbrain-managed"),
      // The same record again, beside the folder and named after its path
      join(dirname(folder), `.gbrain-owner-${createHash("sha256").update(folder).digest("hex")}.json`),
    ].map((path) => ({ path, content: existsSync(path) ? readFileSync(path, "utf8") : null })),
  );
}

export function removeFolderMarks(marks: FolderMark[]): void {
  for (const mark of marks) rmSync(mark.path, { force: true });
}

export function restoreFolderMarks(marks: FolderMark[]): void {
  for (const mark of marks) {
    // gbrain only trusts an ownership record that other users cannot read
    if (mark.content === null) rmSync(mark.path, { force: true });
    else writeTextAtomic(mark.path, mark.content, { private: true });
  }
}
