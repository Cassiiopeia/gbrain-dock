// Dock's own PostgreSQL: set up once, then started and stopped with Dock. It listens on this computer only, on its own
// port, with a password that lives in the OS secret store. No other PostgreSQL on the PC is read or changed.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SQL } from "bun";
import { makeAppLog } from "../core/app-log.ts";
import { brainConfigPath } from "../core/brain.ts";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { storeDatabasePassword } from "../core/database-secret.ts";
import type { ProgressFn } from "../core/download.ts";
import { LOOPBACK_HOST } from "../core/endpoints.ts";
import { errorMessage } from "../core/errors.ts";
import { detectIndent, readJsonObject, readText, writeJsonAtomic } from "../core/fsutil.ts";
import { getSecret, setSecret } from "../core/secrets.ts";
import { realProcessOps } from "../serve/proc.ts";
import { findFreePort } from "../serve/ports.ts";
import { passwordlessUrl } from "./address.ts";
import { checkDatabase, openByUrl, type DatabaseCheck } from "./checks.ts";
import { checkThisComputer, installProgram, isProgramInstalled } from "./private-server-install.ts";
import { serverLayout, type ServerLayout } from "./private-server-layout.ts";
import { createCluster, endLeftovers, folderIdentifier, postmasterPid, removeStalePidFile, SERVER_USER, serverProcesses, startProcess, stopProcess } from "./private-server-process.ts";

const DATABASE = "gbrain";
const SECRET = "private-server-password" as const;
/** Away from 5432: another PostgreSQL on this PC keeps its port. */
const FIRST_PORT = 55432;

interface ServerRecord {
  port: number;
}

export interface PrivateServerState {
  isSetUp: boolean;
  isRunning: boolean;
  url: string | null;
  dataDir: string;
}

const address = (port: number, database: string = DATABASE) => ({ host: LOOPBACK_HOST, port, database, user: SERVER_USER, tls: "off" as const });
const urlFor = (port: number) => passwordlessUrl(address(port));

function readRecord(layout: ServerLayout): ServerRecord | null {
  const read = readJsonObject(layout.record);
  return read.state === "ok" && Number.isInteger(read.value.port) ? { port: read.value.port as number } : null;
}

async function password(ctx: Ctx): Promise<string> {
  const value = await getSecret(ctx, SECRET);
  if (!value) throw new DockError("internal", `the password of Dock's database is missing from the secret store; the database folder is kept: ${serverLayout(ctx).data}`);
  return value;
}

/** One start, stop or set-up at a time: clearing leftovers must not meet a server another command is just starting. */
async function exclusive<T>(layout: ServerLayout, run: () => Promise<T>): Promise<T> {
  mkdirSync(layout.dataRoot, { recursive: true });
  for (let waited = 0; ; waited += 500) {
    try {
      writeFileSync(layout.lock, String(process.pid), { flag: "wx" });
      break;
    } catch (e) {
      // EEXIST: another command holds it; anything else is real
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const owner = Number(readText(layout.lock));
    // A lock still empty after a while was left by a command killed while taking it
    if (owner === process.pid || (owner ? !realProcessOps.isAlive(owner) : waited >= 5000)) rmSync(layout.lock, { force: true });
    else if (waited >= 15 * 60_000) throw new DockError("already_running", "another GBrain-Dock command is working on the database server");
    else await Bun.sleep(500);
  }
  try {
    return await run();
  } finally {
    rmSync(layout.lock, { force: true });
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

/** The brain keeps the port in its address: follow it when the port had to change. */
function followPort(ctx: Ctx, from: number, to: number): void {
  const path = brainConfigPath(ctx);
  const read = readJsonObject(path);
  if (read.state !== "ok" || read.value.database_url !== urlFor(from)) return;
  writeJsonAtomic(path, { ...read.value, database_url: urlFor(to) }, { indent: detectIndent(readText(path)) });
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
  writeJsonAtomic(layout.record, { port } satisfies ServerRecord);
  await startProcess(ctx, layout, port);
  await identify(ctx, layout, port);
  if (record && record.port !== port) followPort(ctx, record.port, port);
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

/** From nothing to a running server; every step is skipped when its result is already there. */
export async function setUpPrivateServer(ctx: Ctx, onProgress?: ProgressFn): Promise<SetUpResult> {
  await checkThisComputer(ctx);
  const layout = serverLayout(ctx);
  return exclusive(layout, async () => {
    await installProgram(ctx, onProgress);
    if (!existsSync(join(layout.data, "PG_VERSION"))) {
      // Stored first: a database folder whose password was never saved could not be opened again
      let secret = await getSecret(ctx, SECRET);
      if (!secret) await setSecret(ctx, SECRET, (secret = randomBytes(32).toString("base64url")));
      onProgress?.({ phase: "PostgreSQL: new database", pct: null, bytes: 0, total: null });
      await createCluster(ctx, layout, secret);
    }
    const port = await bringUp(ctx, layout);
    await prepareDatabase(ctx, port);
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
  return hostname === LOOPBACK_HOST && Number(port) === record.port ? [layout.bin] : undefined;
}

export const isPrivateServerSetUp = (ctx: Ctx) => existsSync(join(serverLayout(ctx).data, "PG_VERSION"));

/** Starts Dock's database when there is one; null when it was never set up. */
export async function startPrivateServer(ctx: Ctx): Promise<string | null> {
  if (!isPrivateServerSetUp(ctx)) return null;
  const layout = serverLayout(ctx);
  if (!isProgramInstalled(layout)) throw new DockError("internal", "the PostgreSQL program is gone; run: gbrain-dock private-server setup --apply");
  return exclusive(layout, async () => urlFor(await bringUp(ctx, layout)));
}

export async function stopPrivateServer(ctx: Ctx): Promise<void> {
  const layout = serverLayout(ctx);
  if (!isPrivateServerSetUp(ctx) || !isProgramInstalled(layout)) return;
  await exclusive(layout, async () => {
    if (await isRunning(ctx, layout)) await stopProcess(ctx, layout);
    await endLeftovers(ctx, layout);
  });
}

export async function privateServerState(ctx: Ctx): Promise<PrivateServerState> {
  const layout = serverLayout(ctx);
  const record = readRecord(layout);
  const isSetUp = isPrivateServerSetUp(ctx);
  return { isSetUp, isRunning: isSetUp && isProgramInstalled(layout) && (await isRunning(ctx, layout)), url: record && isSetUp ? urlFor(record.port) : null, dataDir: layout.data };
}

/** A database that cannot start or stop must not stop Dock itself: the reason goes to Dock's log. */
async function logged(ctx: Ctx, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (e) {
    // Dock runs on: what needs the database says so itself
    makeAppLog(ctx).error("database", errorMessage(e));
  }
}

export const startWithDock = (ctx: Ctx) => logged(ctx, () => startPrivateServer(ctx));
export const stopWithDock = (ctx: Ctx) => logged(ctx, () => stopPrivateServer(ctx));
