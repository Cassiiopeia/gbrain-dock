// Which database address from outside the brain's settings (a variable, the brain folder's .env) gbrain may see.
// gbrain takes such a variable over its settings, so one set for another program moves the brain there.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonObject, writeTextAtomic } from "./fsutil.ts";

export interface OutsideAddress {
  /** Name of the variable, with "(.env)" when the brain folder's file sets it */
  variable: string;
  url: string;
  /** Host, port and database name: all a screen, a log or the record says of the address; "" when it cannot be read */
  place: string;
  /** What the record is kept under: two spellings of one database give one key; null when it cannot be read */
  key: string | null;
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
  /** The database gbrain is held for and the brain folder held: the person's choice is about it */
  held?: { key: string; brainDir: string };
  /** Random, for the keys of addresses that cannot be read */
  salt?: string;
  places: Record<string, PlaceRecord>;
}

/** A database address from outside the brain's settings: what was done with it; a "held" kind waits for the person. */
export interface AddressNotice {
  kind: "notUsed" | "kept" | "unreached" | "memoryThere" | "heldMemory" | "heldUnreadable" | "heldUnreached" | "heldSettings";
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

type Env = Record<string, string | undefined>;

export interface PgTarget {
  host: string;
  port: string;
  database: string;
  user: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Whether an address is of a kind that is not PostgreSQL's: none of gbrain's memory is behind it. */
export const isOtherKind = (url: string) => /^(?!postgres(ql)?:)[a-z][a-z0-9+.-]*:/i.test(url);

/**
 * Whether an "@" shows where the host begins somewhere else than where a parser takes it to: a password with an
 * unencoded "?", "/" or "#" ends the host part early, and its pieces would be read as host, port and database.
 */
function isHostMisread(url: string): boolean {
  const [, authority = "", tail = ""] = /^[a-z]+:\/\/([^/?#]*)(.*)$/is.exec(url) ?? [];
  // A password or user among the options may hold "@", once the host part has shown its own
  const left = authority.includes("@") ? tail.replace(/([?&](password|user)=)[^&#]*/gi, "$1") : tail;
  return left.includes("@");
}

/** No part of a target may hold what only an address has around it. */
const isName = (part: string) => !part.includes("@") && !part.includes("://");

/** "user@/db?host=…" (a socket) has no host for URL to read: one stands in and is taken out again. */
const readUrl = (url: string) => new URL(url.replace(/^([a-z]+:\/\/(?:[^/?#]*@)?)(?=[/?]|$)/i, "$1no.host"));

/**
 * Where an address leads, parts it lacks taken from PG* as gbrain's driver does; null when it does not parse
 * cleanly, and then none of its text is shown, kept or connected to.
 */
export function targetOf(url: string, env: Env = {}): PgTarget | null {
  if (!/^postgres(ql)?:\/\//i.test(url) || isHostMisread(url)) return null;
  try {
    const read = readUrl(url);
    const user = decodeURIComponent(read.username) || read.searchParams.get("user") || env.PGUSER || "";
    const host = read.searchParams.get("host") || decodeURIComponent(read.hostname).replace(/^\[|\]$|^no\.host$/g, "") || env.PGHOST || "localhost";
    const database = decodeURIComponent(read.pathname.slice(1)) || read.searchParams.get("dbname") || env.PGDATABASE || user;
    const port = read.searchParams.get("port") || read.port || env.PGPORT || "5432";
    // Several hosts, or a host with a space in it, is not one place
    if (!isName(host) || !isName(database) || !/^\d+$/.test(port) || host.includes(",") || (!host.startsWith("/") && /\s/.test(host))) return null;
    return { host, port, database, user };
  } catch {
    return null;
  }
}

export function placeOf(url: string, env: Env = {}): string {
  const target = targetOf(url, env);
  return target ? `${target.host}:${target.port}/${target.database}` : "";
}

const keyOfTarget = (target: PgTarget) => `${LOCAL_HOSTS.has(target.host.toLowerCase()) ? "localhost" : target.host.toLowerCase()}:${target.port}/${target.database}`;

const keyOf = (url: string, env: Env) => {
  const target = targetOf(url, env);
  return target ? keyOfTarget(target) : null;
};

/**
 * The record's key for an address. One that cannot be read is known only as itself, by a salted hash: what was
 * answered about it holds while the variable is unchanged, and the record holds none of its text.
 */
export function keyIn(record: AddressRecord, found: OutsideAddress): string {
  if (found.key !== null) return found.key;
  record.salt ??= randomBytes(16).toString("hex");
  return `unreadable:${createHash("sha256").update(record.salt).update(found.url).digest("hex")}`;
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
  const held = record.held ? record.places[record.held.key] : undefined;
  if (!held) return false;
  held.chosen = true;
  delete record.held;
  writeAddressRecord(stateDir, record);
  return true;
}

/** The first non-empty value of `name` in the brain folder's .env, read by the rules of gbrain's own loader (no `export`). */
export function dotenvValue(text: string, name: string): string | null {
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    const found = line.startsWith("#") ? null : /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\r\n]*)$/.exec(line);
    if (found?.[1] !== name) continue;
    let value = found[2]!.trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0]!)) value = value.slice(1, -1);
    else if (value.includes(" #")) value = value.slice(0, value.indexOf(" #")).trim();
    if (value) return value;
  }
  return null;
}

/** The value of `name` as gbrain reads it: the environment, else the brain folder's .env. */
function valueOf(name: string, brainDir: string, env: Env): { variable: string; url: string } | null {
  // A name already in the environment, empty too, is not taken from the file
  if (env[name] !== undefined) return env[name] ? { variable: name, url: env[name] } : null;
  const file = join(brainDir, ".env");
  const url = existsSync(file) ? dotenvValue(readFileSync(file, "utf8"), name) : null;
  return url ? { variable: `${name} (.env)`, url } : null;
}

export function outsideAddress(brainDir: string, env: Env): OutsideAddress | null {
  for (const name of ADDRESS_VARIABLES) {
    const found = valueOf(name, brainDir, env);
    if (found) return { ...found, place: placeOf(found.url, env), key: keyOf(found.url, env) };
  }
  return null;
}

/** An address that names several hosts ("one:5432,two:5432"), written once per host. */
function perHost(url: string): string[] {
  const [, before = "", hosts = "", after = ""] = /^([a-z]+:\/\/(?:[^/?#]*@)?)([^/?#@]*)(.*)$/is.exec(url) ?? [];
  return hosts.includes(",") ? hosts.split(",").map((host) => `${before}${host}${after}`) : [url];
}

/** For comparing only: the places of an address in one key, in any order; null when one of them cannot be read. */
function placesKey(url: string, env: Env): string | null {
  const keys = perHost(url).map((one) => keyOf(one, env));
  return keys.includes(null) ? null : [...new Set(keys)].sort().join(",");
}

/** Whether two addresses name one database; one that cannot be read equals nothing. */
export function isSamePlace(a: string, b: string, env: Env): boolean {
  const key = placesKey(a, env);
  return key !== null && key === placesKey(b, env);
}

/** gbrain is waiting for the person about the variable this process has: nothing that writes into the brain folder is started. */
export function isAddressHeld(ctx: { gbrainHome: string; stateDir: string; env: Env }): boolean {
  const record = readAddressRecord(ctx.stateDir);
  const { held } = record;
  const brainDir = brainDirOf(ctx.gbrainHome);
  if (!held || held.brainDir !== brainDir) return false;
  const found = outsideAddress(brainDir, ctx.env);
  return !!found && keyIn(record, found) === held.key;
}

export function readBrainAddress(brainDir: string): { kind: BrainKind; url: string | null; hasBuiltInDatabase: boolean; isReadable: boolean } {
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
    // Settings that name no place at all and no database in the folder: the memory was reached by the variable
    else if (config.engine === undefined && !hasBuiltInDatabase) kind = "variableOnly";
  }
  return { kind, url, hasBuiltInDatabase, isReadable: read.state === "ok" };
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

/** Whether a login to the settings' address has a password without the outside variable. */
function hasPassword(url: string, env: Env): boolean {
  if (env.PGPASSWORD) return true;
  try {
    // Several hosts share one login
    const read = readUrl(perHost(url)[0]!);
    return !!(read.password || read.searchParams.get("password"));
  } catch {
    return false;
  }
}

function knownAbout(stateDir: string, found: OutsideAddress): PlaceRecord | undefined {
  const record = readAddressRecord(stateDir);
  return record.places[keyIn(record, found)];
}

export const isSameDatabase = (a: string, b: string, env: Env) => isSamePlace(a, b, env) || (!!supabaseProject(a) && supabaseProject(a) === supabaseProject(b));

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
    if (direct && !isSameDatabase(direct.url, brain.url!, env)) emptied[DIRECT_VARIABLE] = "";
    // The settings' own database, and only the variable has a password for it: without it the login fails
    if (found && isSameDatabase(found.url, brain.url!, env) && !hasPassword(brain.url!, env)) delete emptied[found.variable.replace(" (.env)", "")];
    return emptied;
  }
  const known = found ? knownAbout(stateDir, found) : undefined;
  // A brain folder without a database of its own and memory at the address: that is where this brain is
  if (brain.kind === "builtIn" && !brain.hasBuiltInDatabase && known?.result === "memory" && !known.chosen) return {};
  return { ...emptied, [DIRECT_VARIABLE]: "" };
}

/**
 * The environment a brain folder is judged in before it is copied or restored: without the variables once it is
 * decided that they are not this brain's, as they are before.
 */
export function copyEnv(gbrainHome: string, stateDir: string, env: Record<string, string | undefined>): Record<string, string | undefined> {
  const found = outsideAddress(brainDirOf(gbrainHome), env);
  const known = found ? knownAbout(stateDir, found) : undefined;
  // Not a PostgreSQL address: no gbrain memory is behind it
  const isDecided = !!found && isOtherKind(found.url) || !!known && (!!known.chosen || !!known.folderUsed || known.result === "none" || known.result === "empty");
  return isDecided ? { ...env, DATABASE_URL: "", GBRAIN_DATABASE_URL: "" } : env;
}
