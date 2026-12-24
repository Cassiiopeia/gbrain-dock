// PostgreSQL servers running on this computer, found by looking only: no connection, no password, nothing changed.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { realSpawnRun } from "../core/download.ts";
import { programOfPid } from "./private-server-macos.ts";

export interface LocalServer {
  port: number;
  version: string | null;
  /** null: could not be told from the server's files */
  hasVector: boolean | null;
}

async function outputOf(argv: string[]): Promise<string> {
  const result = await realSpawnRun(argv, { timeoutMs: 15_000 }).catch(() => null); // a tool that is not there finds nothing
  return result?.exitCode === 0 ? result.stdout.trim() : "";
}

async function describe(pid: number, port: number): Promise<LocalServer> {
  const program = programOfPid(pid);
  if (!program) return { port, version: null, hasVector: null };
  const version = /(\d+(\.\d+)?)\s*(\(|$)/.exec(await outputOf([program, "--version"]))?.[1] ?? null;
  const shared = await outputOf([join(dirname(program), "pg_config"), "--sharedir"]);
  return { port, version, hasVector: shared ? existsSync(join(shared, "extension", "vector.control")) : null };
}

/** macOS only for now; `ownPort` is Dock's own server, which is not the person's. */
export async function findLocalServers(ownPort: number | null, platform: string = process.platform): Promise<LocalServer[]> {
  if (platform !== "darwin") return [];
  const listing = await outputOf(["/usr/sbin/lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"]);
  const found = new Map<number, number>();
  let pid = 0;
  let command = "";
  for (const line of listing.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("c")) command = line.slice(1);
    else if (line.startsWith("n") && command === "postgres") found.set(Number(line.split(":").pop()), pid);
  }
  return Promise.all([...found].filter(([port]) => port > 0 && port !== ownPort).map(([port, owner]) => describe(owner, port)));
}
