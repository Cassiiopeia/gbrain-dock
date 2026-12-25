// What a built-in (PGlite) database folder must hold before a restore may use it. gbrain makes a new, empty database
// over a folder that lacks these, and the restore would then end "successfully" with no pages.

import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { DockError } from "./contract.ts";
import { readJsonObject } from "./fsutil.ts";
import { m } from "./i18n.ts";
import { isSameFile } from "./same-file.ts";

/** The first of the needed parts the database folder of `brainFolder` lacks; null when all are there. */
export function missingDatabaseFile(brainFolder: string): string | null {
  const database = join(brainFolder, "brain.pglite");
  for (const part of ["PG_VERSION", join("global", "pg_control")]) if (!existsSync(join(database, part))) return `brain.pglite/${part.replaceAll("\\", "/")}`;
  const base = join(database, "base");
  return existsSync(base) && readdirSync(base).length > 0 ? null : "brain.pglite/base";
}

/** Also when the path spells the folder differently (a link higher up, letter case on Windows). */
function isInside(folder: string, path: string): boolean {
  if (resolve(path).startsWith(resolve(folder) + sep)) return true;
  for (let parent = dirname(resolve(path)); parent !== dirname(parent); parent = dirname(parent)) if (isSameFile(parent, folder)) return true;
  return false;
}

/** The `database_path` of a built-in brain's settings when it leads outside `brainFolder`; null otherwise. */
export function databaseOutside(brainFolder: string, config: Record<string, unknown>): string | null {
  return typeof config.database_path === "string" && !isInside(brainFolder, config.database_path) ? config.database_path : null;
}

/**
 * Refuses a brain folder that would be brought in with an incomplete database. A brain on PostgreSQL keeps its pages
 * in the server. `ownFolders` are places a database path may name without being somewhere else to look (the target).
 */
export function refuseIncompleteDatabase(source: string, ownFolders: string[] = []): void {
  const read = readJsonObject(join(source, "config.json"));
  const config = read.state === "ok" ? read.value : {};
  if (config.engine === "postgres") return;
  const missing = missingDatabaseFile(source);
  if (!missing) return;
  // Said where it is: a database kept outside the folder is not copied with it
  const outside = databaseOutside(source, config);
  const isElsewhere = !!outside && existsSync(join(outside, "PG_VERSION")) && !ownFolders.some((folder) => isInside(folder, outside));
  const message = isElsewhere ? m("brain.restore.databaseElsewhere", { from: source, missing, path: outside }) : m("brain.restore.databaseIncomplete", { from: source, missing });
  throw new DockError("bad_arguments", message, "point --from at another copy");
}
