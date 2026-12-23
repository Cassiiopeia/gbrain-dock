// The one place PostgreSQL's own programs are looked for: pg_dump and pg_restore at least as new as the server.

import { existsSync, readdirSync } from "node:fs";
import { delimiter, join } from "node:path";
import { spawnHidden } from "../core/hidden-process.ts";
import { BackupRefusal } from "./refusal.ts";

export interface PostgresTools {
  dump: string;
  restore: string;
  major: number;
}

/** Folders whose sub folders are one install per version, with the path from there to its programs. */
const VERSIONED: [string, string][] = [
  ["/opt/homebrew/opt", "bin"],
  ["/usr/local/opt", "bin"],
  ["/Applications/Postgres.app/Contents/Versions", "bin"],
  ["/usr/lib/postgresql", "bin"],
  ["/usr/local/pgsql", "bin"],
];

/** An app started by the system has a short PATH: the usual install places are searched too. */
function candidateFolders(env: Record<string, string | undefined>): string[] {
  const versioned = VERSIONED.flatMap(([root, tail]) => (existsSync(root) ? readdirSync(root).filter((name) => /postgres|libpq|^\d|latest/.test(name)).map((name) => join(root, name, tail)) : []));
  return [...(env.PATH ?? "").split(delimiter).filter(Boolean), ...versioned];
}

async function majorOf(program: string): Promise<number> {
  const child = spawnHidden([program, "--version"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const text = await new Response(child.stdout).text();
  return Number(/(\d+)(\.\d+)?\s*$/m.exec(text.split("\n")[0] ?? "")?.[1] ?? /\) (\d+)/.exec(text)?.[1] ?? 0);
}

/** The newest pair that can read and write a server of this major version; `folders` is for tests and Dock's own server. */
export async function findPostgresTools(serverMajor: number, env: Record<string, string | undefined>, folders: string[] = candidateFolders(env)): Promise<PostgresTools> {
  const suffix = process.platform === "win32" ? ".exe" : "";
  let best: PostgresTools | null = null;
  for (const folder of new Set(folders)) {
    const dump = join(folder, `pg_dump${suffix}`);
    const restore = join(folder, `pg_restore${suffix}`);
    if (!existsSync(dump) || !existsSync(restore)) continue;
    const major = await majorOf(dump);
    if (major >= serverMajor && major > (best?.major ?? 0)) best = { dump, restore, major };
  }
  if (!best) throw new BackupRefusal("noTools", `pg_dump and pg_restore of version ${serverMajor} or newer are needed and were not found on this computer`, { needed: serverMajor });
  return best;
}
