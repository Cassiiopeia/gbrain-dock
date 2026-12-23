// Source folders that live outside the brain folder carry gbrain's ownership marks for the PostgreSQL brain,
// and gbrain refuses to give a marked folder to another brain. Moving back retires that brain, so the marks are
// set aside for the built-in one and written back when the move is undone.
// gbrain docs/guides/write-refusals.md, "Foreign ownership marker"

import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { writeTextAtomic } from "../core/fsutil.ts";

export interface FolderMark {
  path: string;
  /** null: there was no such file, so undoing removes whatever the new brain wrote */
  content: string | null;
}

export const isInsideFolder = (parent: string, path: string) => !relative(parent, path).startsWith("..");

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
