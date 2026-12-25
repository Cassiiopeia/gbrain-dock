// The folders Dock sets an old brain aside as: moving back (<brain>.on-postgres-<time>) and restoring
// (<brain>.gbrain-dock-replaced-<time>).

import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const ASIDE_MARK = ".on-postgres-";
export const REPLACED_MARK = ".gbrain-dock-replaced-";

/** The time written into a folder name by either mark; NaN when it is neither. */
const timeIn = (text: string) =>
  new Date(text.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z/, "T$1:$2:$3.$4Z").replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/, "$1-$2-$3T$4:$5:$6"));

/** The time goes into the name with ":" and "." written as "-". */
export const asideFolderPath = (brainDir: string, now: Date) => `${brainDir}${ASIDE_MARK}${now.toISOString().replace(/[:.]/g, "-")}`;

/** A free name under the "replaced" mark, so a folder set aside is listed with the other kept ones. */
export function replacedFolderPath(dir: string, now: Date): string {
  const base = `${dir}${REPLACED_MARK}${now.toISOString().replace(/[:.]/g, "-")}`;
  let path = base;
  for (let i = 2; existsSync(path); i++) path = `${base}-${i}`;
  return path;
}

/** A linked brain is set aside beside the folder the link points at, so both places are looked in. */
export function listAsideFolders(brainDir: string): { path: string; movedAt: Date }[] {
  const isLinked = lstatSync(brainDir, { throwIfNoEntry: false })?.isSymbolicLink() === true && existsSync(brainDir);
  const places = isLinked ? [brainDir, realpathSync(brainDir)] : [brainDir];
  return places.flatMap(asideFoldersBeside).sort((a, b) => b.movedAt.getTime() - a.movedAt.getTime());
}

function asideFoldersBeside(brainDir: string): { path: string; movedAt: Date }[] {
  const parent = dirname(brainDir);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .flatMap((name) => [ASIDE_MARK, REPLACED_MARK].filter((mark) => name.startsWith(basename(brainDir) + mark)).map((mark) => ({ name, mark })))
    .map(({ name, mark }) => {
      const path = join(parent, name);
      const stamp = timeIn(name.split(mark)[1]!);
      return { path, movedAt: Number.isNaN(stamp.getTime()) ? statSync(path).mtime : stamp };
    });
}
