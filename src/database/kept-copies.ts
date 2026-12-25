// What moving and restoring leave behind: databases on the server, brain and damaged database folders on this computer.
// Listed so a person can delete them; nothing here deletes anything.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { Ctx } from "../core/context.ts";
import { configPath } from "../core/config.ts";
import { readJsonObject, writeTextAtomic } from "../core/fsutil.ts";
import { measureFolder } from "../onboarding/brain-discovery.ts";
import { listAsideFolders } from "./aside-folder.ts";
import { isThisComputer, type PostgresAddress, TLS_MODES } from "./address.ts";
import { databaseBytes } from "./checks.ts";
import { serverLayout } from "./private-server-layout.ts";

export interface KeptDatabase {
  /** host:port/database */
  name: string;
  /** When Dock last moved to or from it */
  usedAt: string | null;
  /** null: the server did not answer with the stored password */
  bytes: number | null;
}

export interface KeptFolder {
  path: string;
  date: string;
  bytes: number;
  /** "Go back" still needs it */
  isGoBackCopy: boolean;
  /** Dock's damaged database folder, set aside by a restore */
  isDamagedDatabase: boolean;
}

export interface KeptCopies {
  databases: KeptDatabase[];
  folders: KeptFolder[];
  /** The brain's settings cannot tell which database is in use, so there was something to list and none of it is */
  isCurrentUnknown?: boolean;
}

interface Use {
  url: string;
  usedAt: string | null;
  /** Size when Dock last moved: the password is gone after a new check, so the server cannot always be asked */
  bytes?: number | null;
}

const GRADUATED_PREFIX = "brain.pglite.graduated-";

const historyPath = (ctx: Ctx) => join(ctx.stateDir, "database-history.json");

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null; // missing or unreadable: nothing to list from it
  }
}

const readHistory = (ctx: Ctx) => readJson<Use[]>(historyPath(ctx)) ?? [];

/** Only a plainly written URL is read: in anything else a piece of the password could pass for the host or the name. */
const PLAIN_URL = /^postgres(ql)?:\/\/([^@\/?#]*@)?[^@\/?#]+\/[^@\/?#]+(\?[^@#]*)?$/;

export function readDatabaseUrl(databaseUrl: string) {
  if (!PLAIN_URL.test(databaseUrl)) return null;
  try {
    const url = new URL(databaseUrl);
    const port = url.port || "5432";
    const user = decodeURIComponent(url.username);
    const database = decodeURIComponent(url.pathname.slice(1));
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // login: the stored password belongs to one of these and is sent to no other
    return { url, host, port, user, database, name: `${url.hostname}:${port}${url.pathname}`, login: `${url.username}@${url.hostname}:${port}` };
  } catch {
    return null; // a host or a % escape that cannot be read
  }
}

const nameOf = (databaseUrl: string) => readDatabaseUrl(databaseUrl)?.name ?? null;

/** The newest use goes last; the URL never carries a password. */
export function noteDatabase(ctx: Ctx, databaseUrl: string, bytes: number | null = null): void {
  const read = readDatabaseUrl(databaseUrl);
  if (!read) return; // nothing to list it by; the config still names it
  // A URL a person wrote may carry the password: the history never does
  read.url.password = "";
  const others = readHistory(ctx).filter((use) => nameOf(use.url) !== read.name);
  writeTextAtomic(historyPath(ctx), JSON.stringify([...others, { url: read.url.href, usedAt: ctx.now().toISOString(), bytes }], null, 2), { private: true });
}

/** The server last moved to, to fill the form again. */
export function lastAddress(ctx: Ctx): PostgresAddress | null {
  const last = readDatabaseUrl(readHistory(ctx).at(-1)?.url ?? "");
  if (!last) return null;
  const mode = last.url.searchParams.get("sslmode");
  const tls = TLS_MODES.find((known) => known === mode) ?? (mode === "disable" || isThisComputer(last.host) ? "off" : "require");
  return { host: last.host, port: Number(last.port), database: last.database, user: last.user, tls };
}

/** What a restore over Dock's damaged database set aside: <database folder>-broken-<time>. */
export function damagedDatabaseFolders(ctx: Ctx): { path: string; date: Date }[] {
  const root = serverLayout(ctx).dataRoot;
  const prefix = `${basename(root)}-broken-`;
  if (!existsSync(dirname(root))) return [];
  return readdirSync(dirname(root)).filter((name) => name.startsWith(prefix)).map((name) => {
    const path = join(dirname(root), name);
    // A folder the person renamed or copied carries no time in its name
    const time = Number(name.slice(prefix.length));
    return { path, date: Number.isFinite(time) ? new Date(time) : statSync(path).mtime };
  });
}

/** Folders moving back set aside, and the built-in copies gbrain leaves when it moves to PostgreSQL. */
function keptFolders(brainDir: string, isOnPostgres: boolean): { path: string; date: Date; isGoBackCopy: boolean }[] {
  const names = (folder: string) => (existsSync(folder) ? readdirSync(folder) : []);
  const aside = listAsideFolders(brainDir).map((folder) => ({ path: folder.path, date: folder.movedAt, isGoBackCopy: false }));
  const graduated = names(brainDir).filter((name) => name.startsWith(GRADUATED_PREFIX)).map((name) => {
    const path = join(brainDir, name);
    return { path, date: statSync(path).mtime, isGoBackCopy: isOnPostgres };
  });
  return [...aside, ...graduated].sort((a, b) => b.date.getTime() - a.date.getTime());
}

const brainConfig = (folder: string) => readJson<{ engine?: string; database_url?: string }>(join(folder, "config.json"));

/** Every database Dock knows of, by name: from its history and from folders set aside (moves made before it). */
function knownUses(ctx: Ctx, folders: { path: string; date: Date }[]): Map<string, Use> {
  const fromFolders = folders.flatMap((folder) => {
    const url = brainConfig(folder.path)?.database_url;
    return url ? [{ url, usedAt: folder.date.toISOString() }] : [];
  });
  // "" gathers the ones whose address cannot be read
  return new Map<string, Use>([...fromFolders.reverse(), ...readHistory(ctx)].map((use) => [nameOf(use.url) ?? "", use]));
}

/** A settings file that is there and cannot be read or parsed; a missing one is not. */
const isUnreadable = (file: string) => existsSync(file) && readJsonObject(file).state !== "ok";

/** Whether the brain's or Dock's own settings are there and cannot be read. */
export const isSettingsUnreadable = (ctx: Ctx, brainDir: string): boolean => isUnreadable(join(brainDir, "config.json")) || isUnreadable(configPath(ctx.stateDir));

export interface CurrentDatabase {
  /** false: the settings cannot tell, so no database may be called a copy and none may be deleted */
  isKnown: boolean;
  /** host:port/database; null while the brain is in a local file */
  name: string | null;
  /** The local brain folder the settings name */
  localPath: string | null;
}

/** Where the brain is now. A damaged Dock config counts too: the brain folder then falls back to another one. */
export function readCurrentDatabase(ctx: Ctx, brainDir: string): CurrentDatabase {
  const unknown = { isKnown: false, name: null, localPath: null };
  const read = readJsonObject(join(brainDir, "config.json"));
  if (read.state !== "ok" || isUnreadable(configPath(ctx.stateDir))) return unknown;
  const { engine, database_url: url, database_path: path } = read.value as { engine?: string; database_url?: string; database_path?: string };
  // A PostgreSQL brain with no address that can be read: a remote one, or a URL written another way
  if (engine === "postgres" || url) {
    const name = nameOf(url ?? "");
    return name ? { isKnown: true, name, localPath: null } : unknown;
  }
  return engine === "pglite" ? { isKnown: true, name: null, localPath: path ?? null } : unknown;
}

/** The database the brain is in now; null while it is in a local file. */
export function currentDatabaseName(brainDir: string): string | null {
  const current = brainConfig(brainDir);
  return current?.engine === "postgres" ? nameOf(current.database_url ?? "") : null;
}

export function knownDatabases(ctx: Ctx, brainDir: string): ({ name: string; database: string; url: string } | null)[] {
  const uses = knownUses(ctx, keptFolders(brainDir, false));
  const current = brainConfig(brainDir);
  if (current?.engine === "postgres" && current.database_url) uses.set(nameOf(current.database_url) ?? "", { url: current.database_url, usedAt: null });
  return [...uses.values()].map((use) => {
    const read = readDatabaseUrl(use.url);
    return read ? { name: read.name, database: read.database, url: read.url.href } : null;
  });
}

export async function listKeptCopies(ctx: Ctx, brainDir: string, password: string): Promise<KeptCopies> {
  const current = readCurrentDatabase(ctx, brainDir);
  const isOnPostgres = current.name !== null;
  const livePath = current.localPath ? resolve(current.localPath) : null;
  // A folder the settings point into is the brain itself, whatever its name says
  const folders = keptFolders(brainDir, isOnPostgres).filter((folder) => !(livePath && (livePath === resolve(folder.path) || livePath.startsWith(resolve(folder.path) + sep))));
  const uses = knownUses(ctx, folders);
  // Nothing is called a copy while the one in use cannot be told apart
  if (!current.isKnown) return { databases: [], folders: [], isCurrentUnknown: uses.size > 0 || folders.length > 0 || damagedDatabaseFolders(ctx).length > 0 };
  if (current.name) uses.delete(current.name);
  const lastUrl = isOnPostgres ? brainConfig(brainDir)?.database_url : readHistory(ctx).at(-1)?.url;
  const lastLogin = readDatabaseUrl(lastUrl ?? "")?.login;
  const sizeOf = async (use: Use) => (lastLogin && readDatabaseUrl(use.url)?.login === lastLogin ? databaseBytes(use.url, password).catch(() => use.bytes ?? null) : (use.bytes ?? null));
  const databases = await Promise.all([...uses].map(async ([name, use]) => ({ name, usedAt: use.usedAt, bytes: await sizeOf(use) })));
  const damaged = damagedDatabaseFolders(ctx).map((folder) => ({ ...folder, isGoBackCopy: false, isDamagedDatabase: true }));
  const listed = [...folders.map((folder) => ({ ...folder, isDamagedDatabase: false })), ...damaged].sort((a, b) => b.date.getTime() - a.date.getTime());
  return {
    databases: databases.sort((a, b) => (b.usedAt ?? "").localeCompare(a.usedAt ?? "")),
    folders: listed.map((folder) => ({ path: folder.path, date: folder.date.toISOString(), bytes: measureFolder(folder.path).sizeBytes, isGoBackCopy: folder.isGoBackCopy, isDamagedDatabase: folder.isDamagedDatabase })),
  };
}
