// What moving back and forth leaves behind: databases on the server and brain folders on this computer.
// Listed so a person can delete them; nothing here deletes anything.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import { measureFolder } from "../onboarding/brain-discovery.ts";
import { listAsideFolders } from "./aside-folder.ts";
import { isThisComputer, type PostgresAddress, TLS_MODES } from "./address.ts";
import { databaseBytes } from "./checks.ts";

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
}

export interface KeptCopies {
  databases: KeptDatabase[];
  folders: KeptFolder[];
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

export function databaseName(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  return `${url.hostname}:${url.port || "5432"}${url.pathname}`;
}

/** user@host:port: the stored password belongs to one of these and is sent to no other. */
function loginOf(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  return `${url.username}@${url.hostname}:${url.port || "5432"}`;
}

/** The newest use goes last; the URL never carries a password. */
export function noteDatabase(ctx: Ctx, databaseUrl: string, bytes: number | null = null): void {
  const others = readHistory(ctx).filter((use) => databaseName(use.url) !== databaseName(databaseUrl));
  writeTextAtomic(historyPath(ctx), JSON.stringify([...others, { url: databaseUrl, usedAt: ctx.now().toISOString(), bytes }], null, 2), { private: true });
}

/** The server last moved to, to fill the form again. */
export function lastAddress(ctx: Ctx): PostgresAddress | null {
  const last = readHistory(ctx).at(-1);
  if (!last) return null;
  const url = new URL(last.url);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const mode = url.searchParams.get("sslmode");
  const tls = TLS_MODES.find((known) => known === mode) ?? (mode === "disable" || isThisComputer(host) ? "off" : "require");
  return { host, port: Number(url.port || 5432), database: decodeURIComponent(url.pathname.slice(1)), user: decodeURIComponent(url.username), tls };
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
  return new Map<string, Use>([...fromFolders.reverse(), ...readHistory(ctx)].map((use) => [databaseName(use.url), use]));
}

/** The brain's current database and every earlier one, for the uninstall plan. */
export function knownDatabases(ctx: Ctx, brainDir: string): { name: string; database: string }[] {
  const uses = knownUses(ctx, keptFolders(brainDir, false));
  const current = brainConfig(brainDir);
  if (current?.engine === "postgres" && current.database_url) uses.set(databaseName(current.database_url), { url: current.database_url, usedAt: null });
  return [...uses].map(([name, use]) => ({ name, database: decodeURIComponent(new URL(use.url).pathname.slice(1)) }));
}

export async function listKeptCopies(ctx: Ctx, brainDir: string, password: string): Promise<KeptCopies> {
  const current = brainConfig(brainDir);
  const isOnPostgres = current?.engine === "postgres" && !!current.database_url;
  const folders = keptFolders(brainDir, isOnPostgres);
  const uses = knownUses(ctx, folders);
  if (isOnPostgres) uses.delete(databaseName(current.database_url!));
  const lastUrl = isOnPostgres ? current.database_url! : readHistory(ctx).at(-1)?.url;
  const sizeOf = async (use: Use) => (lastUrl && loginOf(use.url) === loginOf(lastUrl) ? databaseBytes(use.url, password).catch(() => use.bytes ?? null) : (use.bytes ?? null));
  const databases = await Promise.all([...uses].map(async ([name, use]) => ({ name, usedAt: use.usedAt, bytes: await sizeOf(use) })));
  return {
    databases: databases.sort((a, b) => (b.usedAt ?? "").localeCompare(a.usedAt ?? "")),
    folders: folders.map((folder) => ({ path: folder.path, date: folder.date.toISOString(), bytes: measureFolder(folder.path).sizeBytes, isGoBackCopy: folder.isGoBackCopy })),
  };
}
