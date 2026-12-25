// The PostgreSQL half of a backup: dump, read the dump back, restore into an empty database.
// The password goes through a password file that is removed afterwards, never a command line.

import { m } from "../core/i18n.ts";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { spawnHidden } from "../core/hidden-process.ts";
import { openByUrl, triggerSql } from "../database/checks.ts";
import { readDatabaseUrl } from "../database/kept-copies.ts";
import type { PostgresTools } from "./postgres-tools.ts";

/** Tables whose rows are compared: what a person would miss. */
export const COUNTED_TABLES = ["pages", "facts", "links", "tags", "timeline_entries", "files"];

const escapeField = (text: string) => text.replace(/[\\:]/g, (found) => `\\${found}`);

export function parsedUrl(databaseUrl: string) {
  const read = readDatabaseUrl(databaseUrl);
  if (!read) throw new DockError("bad_request", m("rare.badAddress"));
  return read;
}

/** Runs a PostgreSQL program with the password in a file only this user can read. */
async function run(ctx: Ctx, databaseUrl: string, password: string, argv: string[], onLine?: (line: string) => void): Promise<string> {
  const { url, host, port, user } = parsedUrl(databaseUrl);
  const folder = join(ctx.stateDir, "run");
  mkdirSync(folder, { recursive: true });
  const passwordFile = join(folder, `pgpass-${process.pid}`);
  writeFileSync(passwordFile, `${escapeField(host)}:${port}:*:${escapeField(user)}:${escapeField(password || decodeURIComponent(url.password))}\n`, { mode: 0o600 });
  chmodSync(passwordFile, 0o600);
  try {
    const env: Record<string, string | undefined> = { ...ctx.env, PGPASSFILE: passwordFile };
    delete env.PGPASSWORD;
    const mode = url.searchParams.get("sslmode");
    if (mode) env.PGSSLMODE = mode;
    const child = spawnHidden(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: env as Record<string, string> });
    const errors = new Response(child.stderr).text();
    let output = "";
    let rest = "";
    const decoder = new TextDecoder();
    for await (const chunk of child.stdout as ReadableStream<Uint8Array>) {
      const text = decoder.decode(chunk, { stream: true });
      if (!onLine) output += text;
      else {
        const lines = (rest + text).split("\n");
        rest = lines.pop()!;
        // The programs end lines with CR LF on Windows
        for (const line of lines) onLine(line.replace(/\r$/, ""));
      }
    }
    if ((await child.exited) !== 0) throw new DockError("internal", (await errors).trim().split("\n").filter(Boolean).slice(0, 2).join(" ") || m("rare.postgresFailed"));
    return output;
  } finally {
    rmSync(passwordFile, { force: true });
  }
}

const connection = (databaseUrl: string, database?: string) => {
  const { host, port, user, database: own } = parsedUrl(databaseUrl);
  return ["--host", host, "--port", port, "--username", user, "--dbname", database ?? own, "--no-password"];
};

export async function serverMajor(databaseUrl: string, password: string): Promise<number> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const [row] = await sql`SELECT current_setting('server_version_num')::int AS version`;
    return Math.floor(Number(row.version) / 10000);
  } finally {
    await sql.close();
  }
}

export async function tableCounts(databaseUrl: string, password: string): Promise<Record<string, number>> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const counts: Record<string, number> = {};
    for (const table of COUNTED_TABLES) {
      const [row] = await sql.unsafe(`SELECT count(*)::int AS count FROM "${table}"`);
      counts[table] = Number(row.count);
    }
    return counts;
  } finally {
    await sql.close();
  }
}

export async function dumpDatabase(ctx: Ctx, tools: PostgresTools, databaseUrl: string, password: string, file: string): Promise<void> {
  await run(ctx, databaseUrl, password, [tools.dump, "--format=custom", "--file", file, ...connection(databaseUrl)]);
}

/** Rows the dump itself holds, read back from the file: no server is asked. */
export async function dumpedCounts(ctx: Ctx, tools: PostgresTools, databaseUrl: string, file: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of COUNTED_TABLES) {
    let isData = false;
    let rows = 0;
    await run(ctx, databaseUrl, "", [tools.restore, "--data-only", "--schema=public", `--table=${table}`, "--file=-", file], (line) => {
      if (line.startsWith("COPY ")) isData = true;
      else if (line === "\\.") isData = false;
      else if (isData) rows++;
    });
    counts[table] = rows;
  }
  return counts;
}

/** What an administrator or Dock already made in the target is left out of the restore. */
async function entriesToSkip(databaseUrl: string, password: string): Promise<RegExp[]> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const skip = [/ SCHEMA - public /, / COMMENT - SCHEMA public /];
    if ((await sql`SELECT 1 FROM pg_extension WHERE extname = 'vector'`).length) skip.push(/ EXTENSION - vector/, / COMMENT - EXTENSION vector/);
    if ((await sql`SELECT 1 FROM pg_event_trigger WHERE evtname = 'auto_rls_on_create_table'`).length) skip.push(/ EVENT TRIGGER - auto_rls_on_create_table /);
    if ((await sql`SELECT 1 FROM pg_proc WHERE proname = 'auto_enable_rls'`).length) skip.push(/ FUNCTION public auto_enable_rls\(\) /);
    return skip;
  } finally {
    await sql.close();
  }
}

export async function isEmptyDatabase(databaseUrl: string, password: string): Promise<boolean> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const [row] = await sql`SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    return row.count === 0;
  } finally {
    await sql.close();
  }
}

/**
 * What an administrator still has to run in this database before this user can restore into it: the dump
 * creates the vector extension and an event trigger, and both need a superuser.
 */
export async function missingSetup(databaseUrl: string, password: string): Promise<string | null> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const [role] = await sql`SELECT rolsuper FROM pg_roles WHERE rolname = current_user`;
    const hasVector = (await sql`SELECT 1 FROM pg_extension WHERE extname = 'vector'`).length > 0;
    const hasTrigger = (await sql`SELECT 1 FROM pg_event_trigger WHERE evtname = 'auto_rls_on_create_table'`).length > 0;
    if (role.rolsuper || (hasVector && hasTrigger)) return null;
    return [hasVector ? null : "CREATE EXTENSION IF NOT EXISTS vector;", hasTrigger ? null : triggerSql(parsedUrl(databaseUrl).user)].filter(Boolean).join("\n");
  } finally {
    await sql.close();
  }
}

export async function restoreDatabase(ctx: Ctx, tools: PostgresTools, targetUrl: string, password: string, file: string, listFile: string): Promise<void> {
  const skip = await entriesToSkip(targetUrl, password);
  const list = await run(ctx, targetUrl, password, [tools.restore, "--list", file]);
  writeFileSync(listFile, list.split("\n").filter((line) => !skip.some((pattern) => pattern.test(`${line} `))).join("\n"));
  try {
    await run(ctx, targetUrl, password, [tools.restore, "--exit-on-error", "--no-owner", "--use-list", listFile, ...connection(targetUrl), file]);
  } finally {
    rmSync(listFile, { force: true });
  }
}
