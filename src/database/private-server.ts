// Dock's own PostgreSQL: set up once, then started and stopped with Dock. It listens on this computer only, on its own
// port, with a password that lives in the OS secret store. No other PostgreSQL on the PC is read or changed.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SQL } from "bun";
import { makeAppLog } from "../core/app-log.ts";
import { brainConfigPath } from "../core/brain.ts";
import { DockError } from "../core/contract.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { storeDatabasePassword } from "../core/database-secret.ts";
import type { ProgressFn } from "../core/download.ts";
import { LOOPBACK_HOST } from "../core/endpoints.ts";
import { errorMessage } from "../core/errors.ts";
import { detectIndent, readJsonObject, readText, writeJsonAtomic } from "../core/fsutil.ts";
import { getSecret, isSecretLost, type KeychainProbe, setSecret } from "../core/secrets.ts";
import { isDockCommand, realProcessOps } from "../serve/proc.ts";
import { findFreePort } from "../serve/ports.ts";
import { passwordlessUrl, isThisComputer } from "./address.ts";
import { readDatabaseUrl } from "./kept-copies.ts";
import { checkDatabase, openByUrl, type DatabaseCheck } from "./checks.ts";
import { checkThisComputer, type InstallDeps, installProgram, isProgramInstalled } from "./private-server-install.ts";
import { serverLayout, type ServerLayout } from "./private-server-layout.ts";
import { finishSwap, hasCutSwap } from "./private-server-swap.ts";
import { createCluster, endLeftovers, folderIdentifier, postmasterPid, removeStalePidFile, resetPassword, SERVER_USER, serverProcesses, startProcess, stopProcess } from "./private-server-process.ts";

const DATABASE = "gbrain";
const SECRET = "private-server-password" as const;
/** Away from 5432: another PostgreSQL on this PC keeps its port. */
const FIRST_PORT = 55432;

interface ServerRecord {
  port: number;
  /** Ports the server had before: folders set aside then still name them. */
  earlierPorts?: number[];
}

export interface PrivateServerState {
  isSetUp: boolean;
  isProgramThere: boolean;
  isRunning: boolean;
  url: string | null;
  dataDir: string;
}

const address = (port: number, database: string = DATABASE) => ({ host: LOOPBACK_HOST, port, database, user: SERVER_USER, tls: "off" as const });
const urlFor = (port: number) => passwordlessUrl(address(port));

function readRecord(layout: ServerLayout): ServerRecord | null {
  const read = readJsonObject(layout.record);
  if (read.state !== "ok" || !Number.isInteger(read.value.port)) return null;
  const earlier = read.value.earlierPorts;
  return { port: read.value.port as number, earlierPorts: Array.isArray(earlier) ? earlier.filter(Number.isInteger) : [] };
}

async function password(ctx: Ctx): Promise<string> {
  const value = await getSecret(ctx, SECRET);
  if (!value) throw new DockError("internal", `the password of Dock's database could not be read from the secret store; the database folder is kept: ${serverLayout(ctx).data}. Try again; if it is gone, run: gbrain-dock private-server setup --apply`);
  return value;
}

export const privateServerPassword = password;

const LOCK_WAIT_MS = 15 * 60_000;

const busy = (who: string) => new DockError("already_running", `another GBrain-Dock command (${who}) is working on the database server`);

/** The turns inside this process, by lock file: the file only tells processes apart, not two tasks of one. */
const turns = new Map<string, Promise<void>>();

/** One start, stop or set-up at a time: clearing leftovers must not meet a server another command is just starting. */
export async function exclusive<T>(layout: ServerLayout, run: () => Promise<T>, maxWaitMs: number = LOCK_WAIT_MS): Promise<T> {
  const began = Date.now();
  const before = turns.get(layout.lock) ?? Promise.resolve();
  let done!: () => void;
  const mine = new Promise<void>((resolve) => (done = resolve));
  turns.set(layout.lock, before.then(() => mine));
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isMyTurn = await Promise.race([before.then(() => true), new Promise<boolean>((resolve) => (timer = setTimeout(resolve, maxWaitMs, false)))]);
    clearTimeout(timer);
    if (!isMyTurn) throw busy("this one");
    return await lockedByFile(layout, run, began, maxWaitMs);
  } finally {
    done();
  }
}

async function lockedByFile<T>(layout: ServerLayout, run: () => Promise<T>, began: number, maxWaitMs: number): Promise<T> {
  mkdirSync(layout.dataRoot, { recursive: true });
  // By the clock, and each owner's command line read once: on Windows that read alone takes seconds
  let seen = null as { pid: number; isDock: boolean } | null;
  for (;;) {
    try {
      writeFileSync(layout.lock, String(process.pid), { flag: "wx" });
      break;
    } catch (e) {
      // EEXIST: another command holds it; anything else is real
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const owner = Number(readText(layout.lock));
    // A lock still empty after a while was left by a command killed while taking it
    // After a restart the number may belong to another program: only a live Dock holds the lock
    // Our own number here is left from an earlier process that had it: the turns above hold this one's tasks back
    const isAlive = owner > 0 && owner !== process.pid && realProcessOps.isAlive(owner);
    if (isAlive && seen?.pid !== owner) seen = { pid: owner, isDock: isDockCommand(await realProcessOps.commandLine(owner)) };
    const isHeld = isAlive && seen!.isDock;
    const waited = Date.now() - began;
    if (owner ? !isHeld : waited >= 5000) rmSync(layout.lock, { force: true });
    else if (waited >= maxWaitMs) throw busy(`pid ${owner}`);
    else await Bun.sleep(500);
  }
  try {
    return await run();
  } finally {
    if (readText(layout.lock) === String(process.pid)) rmSync(layout.lock, { force: true });
  }
}

/** The running server of this database folder: its process is Dock's own program, not a reused pid. */
async function isRunning(ctx: Ctx, layout: ServerLayout): Promise<boolean> {
  const pid = postmasterPid(layout);
  return pid !== null && realProcessOps.isAlive(pid) && (await serverProcesses(ctx, layout)).includes(pid);
}

async function identify(ctx: Ctx, layout: ServerLayout, port: number): Promise<void> {
  const sql = openByUrl(passwordlessUrl(address(port, "postgres")), await password(ctx));
  try {
    const [row] = await sql`SELECT system_identifier::text AS id FROM pg_control_system()`;
    if (row?.id !== (await folderIdentifier(ctx, layout))) throw new DockError("internal", `the server on port ${port} is not Dock's own database`);
  } finally {
    await sql.close();
  }
}

/** The names an address of this PC's own server can have: Dock writes the first, a person may type the other. */
const isThisPc = (host: string) => host === LOOPBACK_HOST || host === "localhost";

/** The brain keeps the port in its address: follow it when the port had to change. Its database and the rest stay. */
export function followPort(ctx: Ctx, from: number, to: number): void {
  const path = brainConfigPath(ctx);
  const read = readJsonObject(path);
  if (read.state !== "ok" || typeof read.value.database_url !== "string" || !URL.canParse(read.value.database_url)) return;
  const url = new URL(read.value.database_url);
  if (!isThisPc(url.hostname) || Number(url.port) !== from) return;
  url.port = String(to);
  writeJsonAtomic(path, { ...read.value, database_url: url.toString() }, { indent: detectIndent(readText(path)) });
}

/**
 * An address of Dock's own server on a port it used before > the port it uses now (an older backup carries the old one).
 * Any other address stays, a server of the person's on that port included (another user name).
 */
export function currentServerUrl(ctx: Ctx, url: string): string {
  const record = readRecord(serverLayout(ctx));
  if (!record || !URL.canParse(url)) return url;
  const parsed = new URL(url);
  if (!isThisPc(parsed.hostname) || parsed.username !== SERVER_USER || !record.earlierPorts?.includes(Number(parsed.port))) return url;
  parsed.port = String(record.port);
  return parsed.toString();
}

/** Finishes a folder switch that was cut off, for a caller that reads the brain folder before any server start. */
export async function finishCutSwap(ctx: Ctx): Promise<void> {
  if (hasCutSwap(ctx)) await exclusive(serverLayout(ctx), async () => void finishSwap(ctx));
}

/** Starts the server, or keeps the one that still runs. Callers hold the lock. */
async function bringUp(ctx: Ctx, layout: ServerLayout): Promise<number> {
  const record = readRecord(layout);
  if (record && (await isRunning(ctx, layout))) {
    await identify(ctx, layout, record.port);
    return record.port;
  }
  await endLeftovers(ctx, layout);
  if (await removeStalePidFile(ctx, layout)) makeAppLog(ctx).info("database", "removed a postmaster.pid left by a server that is gone");
  const wanted = record?.port ?? FIRST_PORT;
  const port = await findFreePort(wanted, [ctx.config.port, ctx.config.uiPort]);
  if (port === null) throw new DockError("internal", `no free port from ${wanted} upward on this PC`);
  const earlierPorts = [...new Set([...(record?.earlierPorts ?? []), ...(record ? [record.port] : [])])].filter((used) => used !== port);
  writeJsonAtomic(layout.record, { port, earlierPorts } satisfies ServerRecord);
  // Together with the record: a start that fails must not leave the brain a port behind what is recorded
  if (record && record.port !== port) followPort(ctx, record.port, port);
  await startProcess(ctx, layout, port);
  await identify(ctx, layout, port);
  return port;
}

async function prepareDatabase(ctx: Ctx, port: number): Promise<void> {
  const secret = await password(ctx);
  const server: SQL = openByUrl(passwordlessUrl(address(port, "postgres")), secret);
  try {
    const found = await server`SELECT 1 FROM pg_database WHERE datname = ${DATABASE}`;
    if (!found.length) await server.unsafe(`CREATE DATABASE ${DATABASE}`);
  } finally {
    await server.close();
  }
  const database = openByUrl(urlFor(port), secret);
  try {
    await database.unsafe("CREATE EXTENSION IF NOT EXISTS vector");
  } finally {
    await database.close();
  }
}

export interface SetUpResult {
  url: string;
  /** The checks of a server to move to; "empty" fails once the brain is in it. */
  checks: DatabaseCheck[];
}

/** The address a brain has when it lives in this server, whatever database of it. */
function brainUrlHere(ctx: Ctx, layout: ServerLayout): string | null {
  const port = readRecord(layout)?.port;
  const config = readJsonObject(brainConfigPath(ctx));
  const url = config.state === "ok" && typeof config.value.database_url === "string" ? config.value.database_url : null;
  if (!url || port === undefined) return null;
  const read = readDatabaseUrl(url);
  return read && isThisPc(read.host) && Number(read.port) === port ? url : null;
}

/** A brain that lives here gets the password back after a new install. */
async function restoreBrainPassword(ctx: Ctx, layout: ServerLayout): Promise<void> {
  if (brainUrlHere(ctx, layout)) await storeDatabasePassword(ctx, await password(ctx));
}

/**
 * The folder is there and its password is gone (an uninstall removed it, a Keychain item was deleted): set a new
 * one. A store that only refuses to answer is left alone, or a readable password would be overwritten.
 */
async function replaceLostPassword(ctx: Ctx, layout: ServerLayout, probe?: KeychainProbe): Promise<void> {
  if (!(await isSecretLost(ctx, SECRET, probe))) {
    await password(ctx); // throws with the reason when the store will not give it
    return;
  }
  if (await isRunning(ctx, layout)) await stopProcess(ctx, layout);
  await endLeftovers(ctx, layout);
  await removeStalePidFile(ctx, layout);
  const fresh = randomBytes(32).toString("base64url");
  await resetPassword(ctx, layout, fresh);
  // Stored after the database took it: a failure before leaves "lost", and the next run sets one again
  await setSecret(ctx, SECRET, fresh);
  makeAppLog(ctx).info("database", "set a new password for Dock's database: the old one was gone");
}

export interface SetUpDeps {
  keychain?: KeychainProbe;
  /** The screen passes a fetch it can cancel. */
  fetch?: InstallDeps["fetch"];
  /** A cancel ends the set-up between its steps; a step already running finishes first. */
  signal?: AbortSignal;
}

/** From nothing to a running server; every step is skipped when its result is already there. */
export async function setUpPrivateServer(ctx: Ctx, onProgress?: ProgressFn, deps: SetUpDeps = {}): Promise<SetUpResult> {
  await checkThisComputer(ctx);

  const layout = serverLayout(ctx);
  return exclusive(layout, async () => {
    deps.signal?.throwIfAborted();
    // A cut switch first: between its two renames there is no database folder, and a new one would be made
    finishSwap(ctx);
    await installProgram(ctx, onProgress, { fetch: deps.fetch });
    deps.signal?.throwIfAborted();
    if (!hasVersionFile(layout)) {
      // Stored first: a database folder whose password was never saved could not be opened again
      let secret = await getSecret(ctx, SECRET);
      if (!secret) await setSecret(ctx, SECRET, (secret = randomBytes(32).toString("base64url")));
      onProgress?.({ phase: "PostgreSQL: new database", pct: null, bytes: 0, total: null });
      await createCluster(ctx, layout, secret);
    } else await replaceLostPassword(ctx, layout, deps.keychain);
    deps.signal?.throwIfAborted();
    forgetUserStop(ctx);
    const port = await bringUp(ctx, layout);
    await prepareDatabase(ctx, port);
    await restoreBrainPassword(ctx, layout);
    return { url: urlFor(port), checks: await checkDatabase(address(port), await password(ctx)) };
  });
}

/** Hands the server's password to gbrain, for a brain that lives in this server. */
export async function shareWithBrain(ctx: Ctx): Promise<void> {
  await storeDatabasePassword(ctx, await password(ctx));
}

/**
 * For backup and restore of a brain in Dock's own server: its own pg_dump and pg_restore, which match it and do not
 * go away with another PostgreSQL. Undefined for any other server.
 */
export function ownServerToolFolders(ctx: Ctx, databaseUrl: string): string[] | undefined {
  const layout = serverLayout(ctx);
  const record = readRecord(layout);
  if (!record || !isProgramInstalled(layout)) return undefined;
  const { hostname, port } = new URL(databaseUrl);
  return isThisPc(hostname) && Number(port) === record.port ? [layout.bin] : undefined;
}

/** False only when the file is not there. Not being allowed to look (which existsSync also answers false to) throws. */
function hasVersionFile(layout: ServerLayout): boolean {
  try {
    statSync(join(layout.data, "PG_VERSION"));
    return true;
  } catch (error) {
    // missing and unreadable lead to opposite actions: only ENOENT means missing
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT") return false;
    throw new DockError("internal", `Dock's database folder cannot be read (${code}): ${layout.data}`);
  }
}

/** Set up once: the database is there, or it was (its record stayed) and its files are broken now. */
export const isPrivateServerSetUp = (ctx: Ctx) => {
  const layout = serverLayout(ctx);
  // the record first: a folder that cannot be looked into still belongs to a database that was set up
  return readRecord(layout) !== null || hasVersionFile(layout);
};

/** Whether the person turned the database off: it stays off until they turn it on or Dock starts again. */
export const isStoppedByUser = (ctx: Ctx) => existsSync(serverLayout(ctx).userStop);

export const forgetUserStop = (ctx: Ctx) => rmSync(serverLayout(ctx).userStop, { force: true });

/** The brain lives in this server and the person turned it off: nothing that reads the brain is to be started. */
export const isBrainDatabaseOff = (ctx: Ctx) => isStoppedByUser(ctx) && brainUrlHere(withSavedConfig(ctx), serverLayout(ctx)) !== null;

export async function startServer(ctx: Ctx, isAskedFor: boolean, maxLockWaitMs?: number): Promise<string | null> {
  if (!isPrivateServerSetUp(ctx)) return null;
  const layout = serverLayout(ctx);
  if (!isProgramInstalled(layout)) throw new DockError("internal", "the PostgreSQL program is gone; run: gbrain-dock private-server setup --apply");
  return exclusive(layout, async () => {
    // Inside the lock: a restore switching the folders right now holds it
    finishSwap(ctx);
    // initdb writes PG_VERSION first: without it the folder a set-up once ran in is damaged, not new
    if (!hasVersionFile(layout)) throw new DockError("internal", `Dock's database is damaged: PG_VERSION is missing in ${layout.data}`);
    // Read inside the lock: a stop that came while this start waited its turn wins
    if (!isAskedFor && isStoppedByUser(ctx)) return null;
    forgetUserStop(ctx);
    return urlFor(await bringUp(ctx, layout));
  }, maxLockWaitMs);
}

/** Starts Dock's database because someone asked for it; null when it was never set up. */
export const startPrivateServer = (ctx: Ctx) => startServer(ctx, true);

/** Stops the server. `isByUser`: the person turned it off; uninstall, update and the end of Dock leave no mark. */
export async function stopPrivateServer(ctx: Ctx, { isByUser = false } = {}): Promise<void> {
  const layout = serverLayout(ctx);
  if (!isPrivateServerSetUp(ctx) || !isProgramInstalled(layout)) return;
  // Marked before the wait and the stop, so the running Dock does not take it for a crash
  if (isByUser) writeFileSync(layout.userStop, "");
  await exclusive(layout, async () => {
    // Again: a start that held the lock meanwhile removed it
    if (isByUser) writeFileSync(layout.userStop, "");
    if (await isRunning(ctx, layout)) await stopProcess(ctx, layout);
    await endLeftovers(ctx, layout);
  });
}

export async function privateServerState(ctx: Ctx): Promise<PrivateServerState> {
  const layout = serverLayout(ctx);
  const record = readRecord(layout);
  const isSetUp = isPrivateServerSetUp(ctx);
  return { isSetUp, isProgramThere: isProgramInstalled(layout), isRunning: isSetUp && isProgramInstalled(layout) && (await isRunning(ctx, layout)), url: record && isSetUp ? urlFor(record.port) : null, dataDir: layout.data };
}

/** Every database of this server that holds a person's data, for the copy uninstall makes. */
export async function ownDatabaseUrls(ctx: Ctx): Promise<{ name: string; url: string }[]> {
  const record = readRecord(serverLayout(ctx));
  if (!record) return [];
  const sql = openByUrl(passwordlessUrl(address(record.port, "postgres")), await password(ctx));
  try {
    const rows = (await sql`SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres' ORDER BY datname`) as { datname: string }[];
    return rows.map((row) => ({ name: row.datname, url: passwordlessUrl(address(record.port, row.datname)) }));
  } finally {
    await sql.close();
  }
}

/** Whether a database address is this server's: uninstall names those as the folder they are in. */
export function isOwnServerUrl(ctx: Ctx, databaseUrl: string): boolean {
  const record = readRecord(serverLayout(ctx));
  if (!record) return false;
  const read = readDatabaseUrl(databaseUrl);
  // Any port it ever had: taking another server for Dock's keeps a folder, the opposite deletes pages
  return !!read && isThisComputer(read.host.toLowerCase()) && [record.port, ...(record.earlierPorts ?? [])].includes(Number(read.port));
}
