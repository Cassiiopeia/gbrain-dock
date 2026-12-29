// A name can differ from another only in case or in Unicode form and still open the same file (the file systems of
// Windows and macOS). Only the file system is asked: names are never compared as normalised text alone, which would
// make two files into one where they are two, and two names of one file (a hard link) stay two.

import { lstatSync, readdirSync, renameSync } from "node:fs";
import { join, sep } from "node:path";

const fold = (name: string): string => name.normalize("NFC").toLowerCase();

/** Volume and file id, read as bigint: a number cannot hold a Windows file id. */
function identity(path: string): string | null {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return stat ? `${stat.dev}:${stat.ino}` : null;
}

/** The entry of `folder` that `name` opens, as the folder lists it; null when nothing is there. */
function listedName(folder: string, name: string): string | null {
  if (!identity(folder)) return null;
  const names = readdirSync(folder);
  if (names.includes(name)) return name;
  const id = identity(join(folder, name));
  return id ? (names.find((entry) => fold(entry) === fold(name) && identity(join(folder, entry)) === id) ?? null) : null;
}

/** Gives what stands in `root` under another spelling of `name` the spelling of `name`, folders included. */
export function spellAs(root: string, name: string): void {
  let folder = root;
  for (const part of name.split(sep)) {
    const listed = listedName(folder, part);
    if (listed && listed !== part) {
      // By way of a third name: a rename between two spellings of one name may do nothing. Not a hidden name: after a
      // cut it lies in the brain that is put back, or in the folder of the unfinished repair, where it can be seen
      const aside = join(folder, `${part}.renaming`);
      renameSync(join(folder, listed), aside);
      renameSync(aside, join(folder, part));
    }
    folder = join(folder, part);
  }
}

/** `pages` under the names their files have in `folder`, so that a file is found by the name it is listed with. */
export function underFileNames(pages: Map<string, string>, folder: string, names: string[]): Map<string, string> {
  const spelled = new Map<string, string[]>();
  for (const page of pages.keys()) spelled.set(fold(page), [...(spelled.get(fold(page)) ?? []), page]);
  const result = new Map(pages);
  for (const name of names) {
    if (pages.has(name)) continue;
    const id = identity(join(folder, name));
    const page = spelled.get(fold(name))?.find((other) => identity(join(folder, other)) === id);
    if (page === undefined || !id) continue;
    result.delete(page);
    result.set(name, pages.get(page)!);
  }
  return result;
}
