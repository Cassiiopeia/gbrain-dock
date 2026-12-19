// Read-only discovery of gbrain brains already on this PC: usual folders and the gbrain entries of AI tools' MCP settings.
// Never opens a database, never reads a token: of a remote entry only the host stays.

import { existsSync, lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, readText } from "../core/fsutil.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";

export type BrainOrigin = "default-folder" | "gbrain-home-env" | "claude-code" | "codex";

/** Who holds the brain open right now (from gbrain's own lock report). */
export interface BrainHolder {
  pid: number | null;
  /** "serve" for a live MCP server, else the gbrain subcommand. */
  subcommand: string | null;
}

export interface FoundLocalBrain {
  /** The `.gbrain` folder. */
  folder: string;
  origins: BrainOrigin[];
  /** config.json and the database folder both exist. */
  isValid: boolean;
  engine: string | null;
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  sizeBytes: number;
  /** Newest file change in the folder (ISO); the last time anything wrote to it. */
  newestChangeAt: string | null;
  /** null: could not tell (gbrain missing or not asked). */
  isInUse: boolean | null;
  holder: BrainHolder | null;
  /** AI tools whose gbrain entry points at this folder. */
  connectedTools: string[];
}

export interface FoundRemoteBrain {
  /** host:port only; no path, query, user or token. */
  host: string;
  tools: string[];
}

export interface BrainDiscovery {
  local: FoundLocalBrain[];
  remote: FoundRemoteBrain[];
}

export interface ToolEntry {
  tool: string;
  /** Settings file holding the entry and the server name inside it (for repointing). */
  file: string;
  serverName: string;
  transport: "stdio" | "http";
  /** stdio: the `.gbrain` folder it runs on. http: null. */
  folder: string | null;
  host: string | null;
}

export type LockProbe = (folder: string) => Promise<{ isInUse: boolean | null; holder: BrainHolder | null }>;

const BRAIN_FOLDER_NAME = ".gbrain";

/** Host and port of a URL, nothing else; null when it is not a URL. */
export function hostOnly(url: string): string | null {
  try {
    return new URL(url).host || null;
  } catch {
    // Not a URL: nothing is kept
    return null;
  }
}

const isGbrainName = (name: string) => /gbrain/i.test(name);

function folderFromHome(gbrainHome: string): string {
  return join(gbrainHome, BRAIN_FOLDER_NAME);
}

export function claudeEntries(ctx: Ctx): ToolEntry[] {
  const files = [join(ctx.home, ".claude.json")];
  try {
    for (const name of readdirSync(ctx.home)) if (name.toLowerCase().startsWith(".claude-")) files.push(join(ctx.home, name, ".claude.json"));
  } catch {
    // home not listable: only the default settings file is read
  }
  const entries: ToolEntry[] = [];
  for (const file of files) {
    const read = readJsonObject(file);
    if (read.state !== "ok") continue;
    const servers = read.value.mcpServers as Record<string, Record<string, unknown>> | undefined;
    for (const [name, server] of Object.entries(servers ?? {})) {
      if (!server || typeof server !== "object") continue;
      const url = typeof server.url === "string" ? server.url : null;
      const command = typeof server.command === "string" ? server.command : "";
      const args = Array.isArray(server.args) ? server.args.map(String).join(" ") : "";
      if (!isGbrainName(name) && !/gbrain/i.test(`${command} ${args} ${url ?? ""}`)) continue;
      if (url) entries.push({ tool: "claude-code", file, serverName: name, transport: "http", folder: null, host: hostOnly(url) });
      else {
        // Only GBRAIN_HOME is read from env; every other value (keys, tokens) stays unread
        const env = server.env as Record<string, unknown> | undefined;
        const home = typeof env?.GBRAIN_HOME === "string" ? env.GBRAIN_HOME : ctx.home;
        entries.push({ tool: "claude-code", file, serverName: name, transport: "stdio", folder: folderFromHome(home), host: null });
      }
    }
  }
  return entries;
}

/** [mcp_servers.<gbrain...>] blocks of Codex's config.toml: url (host kept) or command with GBRAIN_HOME; headers never read. */
export function codexEntries(ctx: Ctx): ToolEntry[] {
  const codexHome = ctx.isolated ? join(ctx.home, ".codex") : ctx.env.CODEX_HOME || join(ctx.home, ".codex");
  const file = join(codexHome, "config.toml");
  const text = readText(file);
  if (!text) return [];
  const entries: ToolEntry[] = [];
  const blocks = text.split(/^\s*\[/m).slice(1);
  for (const block of blocks) {
    // A server header only: `[mcp_servers.name]` or `[mcp_servers."name"]`; its sub-tables (`[mcp_servers.name.http_headers]`) are not servers
    const header = /^\s*mcp_servers\s*\.\s*(?:"([^"\]]+)"|([A-Za-z0-9_-]+))\s*\]/.exec(block);
    const serverName = header?.[1] ?? header?.[2];
    if (!serverName || !isGbrainName(serverName)) continue;
    const url = /^\s*url\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    if (url) {
      entries.push({ tool: "codex", file, serverName, transport: "http", folder: null, host: hostOnly(url) });
      continue;
    }
    const home = /GBRAIN_HOME\s*=\s*"([^"]+)"/.exec(block)?.[1] ?? ctx.home;
    entries.push({ tool: "codex", file, serverName, transport: "stdio", folder: folderFromHome(home), host: null });
  }
  return entries;
}

/** Size and newest change of everything under a folder (sockets and unreadable entries are skipped). */
export function measureFolder(folder: string): { sizeBytes: number; newestChangeAt: string | null } {
  let sizeBytes = 0;
  let newest = 0;
  const walk = (dir: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      // unreadable folder: counted as empty
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      try {
        const stat = lstatSync(path);
        if (stat.isDirectory()) walk(path);
        else if (stat.isFile()) {
          sizeBytes += stat.size;
          newest = Math.max(newest, stat.mtimeMs);
        }
      } catch {
        // vanished while walking: skipped
      }
    }
  };
  walk(folder);
  return { sizeBytes, newestChangeAt: newest ? new Date(newest).toISOString() : null };
}

/** Whether gbrain holds the brain open, from `gbrain engine status --json` (engine-free: it does not open the database). */
export function gbrainLockProbe(ctx: Ctx): LockProbe {
  const gbrain = makeGbrainRunner(ctx);
  return async (folder) => {
    if (basename(folder) !== BRAIN_FOLDER_NAME || !gbrain.locate()) return { isInUse: null, holder: null };
    const run = await gbrain.run(["engine", "status", "--json"], { timeoutMs: 30_000, env: { GBRAIN_HOME: dirname(folder) } });
    const lock = (run.json as { pglite_lock?: { held?: boolean; pid?: number; subcommand?: string } } | null)?.pglite_lock;
    if (run.exitCode !== 0 || !lock) return { isInUse: null, holder: null };
    return { isInUse: !!lock.held, holder: lock.held ? { pid: lock.pid ?? null, subcommand: lock.subcommand ?? null } : null };
  };
}

function inspectFolder(folder: string) {
  const config = readJsonObject(join(folder, "config.json"));
  const isValid = config.state === "ok" && existsSync(join(folder, "brain.pglite"));
  const value = config.state === "ok" ? config.value : {};
  const dimensions = Number(value.embedding_dimensions);
  return {
    isValid,
    engine: typeof value.engine === "string" ? value.engine : null,
    embeddingModel: typeof value.embedding_model === "string" ? value.embedding_model : null,
    embeddingDimensions: Number.isFinite(dimensions) && dimensions > 0 ? dimensions : null,
  };
}

/** Everything the first setup needs to offer "bring your brain over": local folders (with size, lock state) and remote hosts. */
export async function discoverBrains(ctx: Ctx, probe: LockProbe = gbrainLockProbe(ctx)): Promise<BrainDiscovery> {
  const found = new Map<string, FoundLocalBrain>();
  const remote = new Map<string, Set<string>>();
  const ownHost = `127.0.0.1:${ctx.config.port}`;
  const addLocal = async (folder: string, origin: BrainOrigin, tool?: string) => {
    const key = resolve(folder).toLowerCase();
    // The brain gbrain-dock itself runs on is not "found": it is already in use here
    const existing = found.get(key);
    if (existing) {
      if (!existing.origins.includes(origin)) existing.origins.push(origin);
      if (tool && !existing.connectedTools.includes(tool)) existing.connectedTools.push(tool);
      return;
    }
    if (!existsSync(folder)) return;
    const lock = await probe(folder);
    found.set(key, { folder: resolve(folder), origins: [origin], ...inspectFolder(folder), ...measureFolder(folder), ...lock, connectedTools: tool ? [tool] : [] });
  };
  await addLocal(folderFromHome(ctx.home), "default-folder");
  if (!ctx.isolated && ctx.env.GBRAIN_HOME) await addLocal(folderFromHome(ctx.env.GBRAIN_HOME), "gbrain-home-env");
  for (const entry of [...claudeEntries(ctx), ...codexEntries(ctx)]) {
    if (entry.transport === "stdio" && entry.folder) await addLocal(entry.folder, entry.tool === "codex" ? "codex" : "claude-code", entry.tool);
    else if (entry.host && entry.host !== ownHost && entry.host !== `localhost:${ctx.config.port}`) remote.set(entry.host, (remote.get(entry.host) ?? new Set()).add(entry.tool));
  }
  return { local: [...found.values()], remote: [...remote].map(([host, tools]) => ({ host, tools: [...tools] })) };
}
