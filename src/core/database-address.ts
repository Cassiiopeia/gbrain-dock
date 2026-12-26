// Which database address from outside the brain's settings (a variable, the brain folder's .env) gbrain may see.
// gbrain takes such a variable over its settings, so one set for another program moves the brain there.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonObject, writeTextAtomic } from "./fsutil.ts";

export interface OutsideAddress {
  /** Name of the variable, with "(.env)" when the brain folder's file sets it */
  variable: string;
  url: string;
  /** Host, port and database name: all a screen, a log or the record says of the address */
  place: string;
}

/** Where the brain's settings say the memory is. */
export type BrainKind = "settingsAddress" | "variableOnly" | "builtIn" | "noBrain" | "unclear";

/** What the one look into a database found; "unreadable" = gbrain's tables are there and cannot be read. */
export type LookResult = "none" | "empty" | "memory" | "unreadable";

/** What is remembered about one host and database name. */
export interface PlaceRecord {
  variable: string;
  place: string;
  /** Set only when the database answered: it is not connected to again */
  result?: LookResult;
  /** Pages counted there, when there is memory */
  pages?: number;
  /** The person chose the brain in this folder */
  chosen?: boolean;
  /** This folder's brain was started without the look: memory found later is only told */
  folderUsed?: boolean;
}

export interface AddressRecord {
  /** The place gbrain is held for, so the person's choice is about it */
  held?: string;
  places: Record<string, PlaceRecord>;
}

/** A database address from outside the brain's settings: what was done with it; a "held" kind waits for the person. */
export interface AddressNotice {
  kind: "notUsed" | "kept" | "unreached" | "memoryThere" | "heldMemory" | "heldUnreadable" | "heldUnreached";
  variable: string;
  place: string;
  /** Pages counted there and in this folder's brain, for a held one */
  pages?: number;
  folderPages?: number | null;
  hasFolderBrain?: boolean;
}

const ADDRESS_VARIABLES = ["GBRAIN_DATABASE_URL", "DATABASE_URL"];
const DIRECT_VARIABLE = "GBRAIN_DIRECT_DATABASE_URL";

export const brainDirOf = (gbrainHome: string) => join(gbrainHome, ".gbrain");

export function placeOf(url: string): string {
  try {
    const read = new URL(url);
    return `${read.hostname.toLowerCase()}:${read.port || "5432"}${read.pathname}`;
  } catch {
    // An address that cannot be read is not repeated: it may hold a password
    return "?";
  }
}

export function readAddressRecord(stateDir: string): AddressRecord {
  const read = readJsonObject(join(stateDir, "database-address.json"));
  const value = (read.state === "ok" ? read.value : {}) as Partial<AddressRecord>;
  return { ...value, places: value.places ?? {} };
}

export function writeAddressRecord(stateDir: string, record: AddressRecord): void {
  writeTextAtomic(join(stateDir, "database-address.json"), JSON.stringify(record, null, 2), { private: true });
}

/** The person answers a hold: from now on the brain in this folder, and the database is left alone. */
export function chooseFolderBrain(stateDir: string): boolean {
  const record = readAddressRecord(stateDir);
  const held = record.held ? record.places[record.held] : undefined;
  if (!held) return false;
  held.chosen = true;
  delete record.held;
  writeAddressRecord(stateDir, record);
  return true;
}

/** The value of `name` as gbrain reads it: the environment, else the brain folder's .env. */
function valueOf(name: string, brainDir: string, env: Record<string, string | undefined>): { variable: string; url: string } | null {
  // A name already in the environment, empty too, is not taken from the file
  if (env[name] !== undefined) return env[name] ? { variable: name, url: env[name] } : null;
  const file = join(brainDir, ".env");
  if (!existsSync(file)) return null;
  const url = new RegExp(`^\\s*${name}\\s*=\\s*(["']?)([^"'#\\r\\n]+)\\1`, "m").exec(readFileSync(file, "utf8"))?.[2]?.trim();
  return url ? { variable: `${name} (.env)`, url } : null;
}

export function outsideAddress(brainDir: string, env: Record<string, string | undefined>): OutsideAddress | null {
  for (const name of ADDRESS_VARIABLES) {
    const found = valueOf(name, brainDir, env);
    if (found) return { ...found, place: placeOf(found.url) };
  }
  return null;
}

export function readBrainAddress(brainDir: string): { kind: BrainKind; url: string | null; hasBuiltInDatabase: boolean } {
  const read = readJsonObject(join(brainDir, "config.json"));
  const config = (read.state === "ok" ? read.value : {}) as { engine?: unknown; database_url?: unknown; database_path?: unknown };
  const path = typeof config.database_path === "string" ? config.database_path : null;
  const hasBuiltInDatabase = existsSync(join(brainDir, "brain.pglite")) || (!!path && existsSync(path));
  const url = typeof config.database_url === "string" && config.database_url ? config.database_url : null;
  let kind: BrainKind = "unclear";
  if (read.state === "missing") kind = "noBrain";
  else if (read.state === "ok") {
    if (config.engine === "pglite") kind = "builtIn";
    else if (url) kind = "settingsAddress";
    else if (config.engine === "postgres") kind = "variableOnly";
    else if (path) kind = "builtIn";
  }
  return { kind, url, hasBuiltInDatabase };
}

/** The project of a Supabase address, in either of the two shapes gbrain uses for one database. */
function supabaseProject(url: string): string | null {
  try {
    const { hostname, username } = new URL(url);
    if (hostname.endsWith(".pooler.supabase.com")) return decodeURIComponent(username).split(".")[1] ?? null;
    return /^db\.([a-z0-9]+)\.supabase\.co$/i.exec(hostname)?.[1] ?? null;
  } catch {
    return null;
  }
}

const isSameDatabase = (a: string, b: string) => placeOf(a) === placeOf(b) || (!!supabaseProject(a) && supabaseProject(a) === supabaseProject(b));

/**
 * Variables to empty for a gbrain child: gbrain reads an empty one as not set, and its .env file then adds nothing.
 * Empty when no address comes from outside, or when this brain is only reachable through it.
 */
export function addressOverrides(gbrainHome: string, stateDir: string, env: Record<string, string | undefined>): Record<string, string> {
  const brainDir = brainDirOf(gbrainHome);
  const found = outsideAddress(brainDir, env);
  const direct = valueOf(DIRECT_VARIABLE, brainDir, env);
  if (!found && !direct) return {};
  const brain = readBrainAddress(brainDir);
  if (brain.kind === "variableOnly") return {};
  const emptied: Record<string, string> = found ? { DATABASE_URL: "", GBRAIN_DATABASE_URL: "" } : {};
  if (brain.kind === "settingsAddress") {
    // gbrain connects to a direct address of another database and then refuses to write
    if (direct && !isSameDatabase(direct.url, brain.url!)) emptied[DIRECT_VARIABLE] = "";
    return emptied;
  }
  const known = found ? readAddressRecord(stateDir).places[found.place] : undefined;
  // No database of its own on this computer and memory at the address: that is where this brain is
  if (!brain.hasBuiltInDatabase && known?.result === "memory" && !known.chosen) return {};
  return { ...emptied, [DIRECT_VARIABLE]: "" };
}

/**
 * The environment a brain folder is judged in before it is copied or restored: without the variables once it is
 * decided that they are not this brain's, as they are before.
 */
export function copyEnv(gbrainHome: string, stateDir: string, env: Record<string, string | undefined>): Record<string, string | undefined> {
  const found = outsideAddress(brainDirOf(gbrainHome), env);
  const known = found ? readAddressRecord(stateDir).places[found.place] : undefined;
  const isDecided = !!known && (!!known.chosen || !!known.folderUsed || known.result === "none" || known.result === "empty");
  return isDecided ? { ...env, DATABASE_URL: "", GBRAIN_DATABASE_URL: "" } : env;
}
