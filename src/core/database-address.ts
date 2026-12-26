// Which database address from outside the brain's settings (a variable, the brain folder's .env) gbrain may see.
// gbrain takes such a variable over its settings, so one set for another program moves the brain there.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonObject } from "./fsutil.ts";

export interface OutsideAddress {
  /** Name of the variable, with "(.env)" when the brain folder's file sets it */
  variable: string;
  url: string;
  /** Host, port and database name: all a screen or log says of the address */
  place: string;
}

/** Where the brain's settings say the memory is. */
export type BrainKind = "settingsAddress" | "variableOnly" | "builtIn" | "noBrain" | "unclear";

/** What a read-only look into the address found: gbrain memory, gbrain tables without memory, neither, or no answer. */
export type AddressFinding = "memory" | "tables" | "none" | "unknown";

const ADDRESS_VARIABLES = ["GBRAIN_DATABASE_URL", "DATABASE_URL"];

export const brainDirOf = (gbrainHome: string) => join(gbrainHome, ".gbrain");

export const addressRecordPath = (stateDir: string) => join(stateDir, "database-address.json");

export const addressKey = (url: string) => createHash("sha256").update(url).digest("hex");

export function placeOf(url: string): string {
  try {
    const read = new URL(url);
    return `${read.hostname}:${read.port || "5432"}${read.pathname}`;
  } catch {
    // An address that cannot be read is not repeated: it may hold a password
    return "?";
  }
}

export function outsideAddress(brainDir: string, env: Record<string, string | undefined>): OutsideAddress | null {
  for (const name of ADDRESS_VARIABLES) {
    const url = env[name];
    if (url) return { variable: name, url, place: placeOf(url) };
  }
  const file = join(brainDir, ".env");
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  for (const name of ADDRESS_VARIABLES) {
    // A name already in the environment, empty too, is not taken from the file
    if (env[name] !== undefined) continue;
    const url = new RegExp(`^\\s*${name}\\s*=\\s*(["']?)([^"'#\\r\\n]+)\\1`, "m").exec(text)?.[2]?.trim();
    if (url) return { variable: `${name} (.env)`, url, place: placeOf(url) };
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

/**
 * Variables to empty for a gbrain child: gbrain reads an empty one as not set, and its .env file then adds nothing.
 * Empty when no address comes from outside, or when this brain is only reachable through it.
 */
export function addressOverrides(gbrainHome: string, stateDir: string, env: Record<string, string | undefined>): Record<string, string> {
  const brainDir = brainDirOf(gbrainHome);
  const found = outsideAddress(brainDir, env);
  if (!found) return {};
  const brain = readBrainAddress(brainDir);
  if (brain.kind === "variableOnly") return {};
  const emptied = { DATABASE_URL: "", GBRAIN_DATABASE_URL: "" };
  if (brain.kind === "settingsAddress") return emptied;
  const record = readJsonObject(addressRecordPath(stateDir));
  const last = (record.state === "ok" ? record.value : {}) as { key?: unknown; finding?: unknown };
  // No database of its own on this computer and memory at the address: that is where this brain is
  if (!brain.hasBuiltInDatabase && last.key === addressKey(found.url) && last.finding === "memory") return {};
  return { ...emptied, GBRAIN_DIRECT_DATABASE_URL: "" };
}
