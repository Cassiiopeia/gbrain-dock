// The folder moving back sets the old brain aside as: <brain folder>.on-postgres-<time>.

import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const ASIDE_MARK = ".on-postgres-";

/** The time goes into the name with ":" and "." written as "-". */
export const asideFolderPath = (brainDir: string, now: Date) => `${brainDir}${ASIDE_MARK}${now.toISOString().replace(/[:.]/g, "-")}`;

/** Newest first. */
export function listAsideFolders(brainDir: string): { path: string; movedAt: Date }[] {
  const parent = dirname(brainDir);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .filter((name) => name.startsWith(basename(brainDir) + ASIDE_MARK))
    .map((name) => {
      const path = join(parent, name);
      const stamp = new Date(name.split(ASIDE_MARK)[1]!.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z/, "T$1:$2:$3.$4Z"));
      return { path, movedAt: Number.isNaN(stamp.getTime()) ? statSync(path).mtime : stamp };
    })
    .sort((a, b) => b.movedAt.getTime() - a.movedAt.getTime());
}
