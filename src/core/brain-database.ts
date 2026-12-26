// What a built-in (PGlite) database folder must hold before a restore may use it. gbrain makes a new, empty database
// over a folder that lacks these, and the restore would then end "successfully" with no pages.

import { existsSync, readdirSync, readFileSync } from "node:fs";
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
 * The variables that make gbrain open a PostgreSQL server instead of a built-in brain's own folder, from its
 * environment or the `.env` file in the brain folder. GBRAIN_DIRECT_DATABASE_URL is not one: gbrain reads it only
 * for a brain that is on PostgreSQL already.
 */
const ADDRESS_VARIABLES = ["GBRAIN_DATABASE_URL", "DATABASE_URL"];

/** Bun loads these from the working folder, and gbrain ignores a DATABASE_URL that came from one of them. */
const CWD_DOTENV_FILES = [".env", ".env.local", ".env.development", ".env.development.local", ".env.production", ".env.production.local", ".env.test", ".env.test.local"];

/** The values a dotenv file assigns to `name`; empty when there is no such file. */
function dotenvValues(file: string, name: string): string[] {
  if (!existsSync(file)) return [];
  const assignment = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`);
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => assignment.exec(line)?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2") ?? "")
    .filter((value) => value && !value.startsWith("#"));
}

/** Where gbrain would find a PostgreSQL address for this brain folder; null when it opens the folder's own database. */
export function databaseServerNamedBy(brainFolder: string, env: Record<string, string | undefined>): string | null {
  const read = readJsonObject(join(brainFolder, "config.json"));
  if (read.state === "ok" && (read.value.engine === "postgres" || read.value.database_url)) return "config.json";
  for (const name of ADDRESS_VARIABLES) {
    const value = env[name];
    const isFromProject = name === "DATABASE_URL" && !!value && CWD_DOTENV_FILES.some((file) => dotenvValues(file, name).includes(value));
    if (value && !isFromProject) return name;
    if (!value && dotenvValues(join(brainFolder, ".env"), name).length) return `.env: ${name}`;
  }
  return null;
}

/**
 * Refuses, before anything is copied or gbrain is run, a brain whose pages are in a PostgreSQL server: a copy of the
 * folder would open the same database as the original.
 */
export function refuseDatabaseServer(source: string, env: Record<string, string | undefined>): void {
  const file = join(source, "config.json");
  // Damaged settings do not say that the pages are in the folder: a brain on PostgreSQL may have an old one left
  if (readJsonObject(file).state === "invalid") throw new DockError("bad_arguments", m("brain.copy.settingsUnreadable", { file }));
  const where = databaseServerNamedBy(source, env);
  if (!where) return;
  const key = where === "config.json" ? "brain.copy.databaseServer" : "brain.copy.databaseAddress";
  throw new DockError("bad_arguments", m(key, { from: source, where }));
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
