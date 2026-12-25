// What a built-in (PGlite) database folder must hold before a restore may use it. gbrain makes a new, empty database
// over a folder that lacks these, and the restore would then end "successfully" with no pages.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** The first of the needed parts the database folder of `brainFolder` lacks; null when all are there. */
export function missingDatabaseFile(brainFolder: string): string | null {
  const database = join(brainFolder, "brain.pglite");
  for (const part of ["PG_VERSION", join("global", "pg_control")]) if (!existsSync(join(database, part))) return `brain.pglite/${part.replaceAll("\\", "/")}`;
  const base = join(database, "base");
  return existsSync(base) && readdirSync(base).length > 0 ? null : "brain.pglite/base";
}
