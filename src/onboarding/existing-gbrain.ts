// Read-only look at the gbrain already on this PC, for the screen that asks what gbrain-dock should do with it.
// Opens no database and reads no secret: of the database address only host and port stay, of an AI tool's entry only its name.

import { brainConfigPath, brainDir, gbrainVersionFromCli, inspectBrain } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { listProcessCommandLines, type ProcessCommandLine } from "../serve/proc.ts";
import { readServerPid } from "../serve/runtime.ts";
import { listServeHttpHolders } from "../serve/user-server-holder.ts";
import { claudeEntries, codexEntries, measureFolder } from "./brain-discovery.ts";
import { readExistingGbrainState, type ExistingGbrainChoice, type ExistingGbrainJob } from "./existing-gbrain-choice.ts";
import { isUsersOwnGbrain } from "./existing-gbrain-hold.ts";
import { listGbrainBackgroundJobs, type ScheduledTaskReader } from "./existing-gbrain-background.ts";
import { planSeparateStart, type SeparateStartPlan } from "./existing-gbrain-separate.ts";

export interface ExistingBrainView {
  /** The `.gbrain` folder. */
  folder: string;
  engine: string | null;
  /** host:port of a Postgres database; never a user, password or path. */
  databaseEndpoint: string | null;
  /** The database is on another computer or shared (not on this PC): writes there change the shared brain. */
  isRemote: boolean;
  /** Only a PGlite brain is a folder that can be copied. */
  canCopy: boolean;
  sizeBytes: number | null;
}

export interface ExistingGbrainView {
  /** The user's own gbrain and brain are on this PC. */
  isFound: boolean;
  /** Found and never answered: the screen opens by itself. */
  isPending: boolean;
  choice: ExistingGbrainChoice | null;
  enabledJobs: ExistingGbrainJob[];
  version: string | null;
  brain: ExistingBrainView | null;
  servers: { pid: number; port: number | null }[];
  /** Names of background jobs set up for this gbrain (not gbrain-dock's own). */
  backgroundJobs: string[];
  /** AI tools with a gbrain entry; only names, nothing is changed. */
  connectedTools: { tool: string; serverName: string }[];
  /** What "start a separate new gbrain" would create. */
  separate: SeparateStartPlan;
}

export interface ExistingGbrainProbes {
  listProcesses: () => Promise<ProcessCommandLine[] | null>;
  readScheduledTasks?: ScheduledTaskReader;
  inUse?: (port: number) => Promise<boolean>;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Host and port of a database URL (never the user or password); null when the text is not a URL. */
export function databaseEndpointOf(url: string): { host: string; port: number | null } | null {
  try {
    const parsed = new URL(url);
    return parsed.hostname ? { host: parsed.hostname, port: parsed.port ? Number(parsed.port) : null } : null;
  } catch {
    // Not a URL: nothing is kept
    return null;
  }
}

/** `ssh -L <local port>:host:port` in the process list: the local end of a tunnel to another computer. */
export function isTunnelLocalPort(processes: ProcessCommandLine[], port: number): boolean {
  const forward = new RegExp(`-L\\s*(?:[^\\s:]+:)?${port}:`);
  return processes.some((row) => /(^|[\\/\s])ssh(\.exe)?\s/i.test(`${row.commandLine} `) && forward.test(row.commandLine));
}

/** One line per tool and entry name: the same entry in several profile files of one tool counts once. */
function distinctToolEntries(ctx: Ctx): { tool: string; serverName: string }[] {
  const byKey = new Map<string, { tool: string; serverName: string }>();
  for (const entry of [...claudeEntries(ctx), ...codexEntries(ctx)]) byKey.set(`${entry.tool}:${entry.serverName}`, { tool: entry.tool, serverName: entry.serverName });
  return [...byKey.values()];
}

function describeBrain(ctx: Ctx, processes: ProcessCommandLine[]): ExistingBrainView {
  const brainInfo = inspectBrain(ctx);
  const folder = brainDir(ctx);
  if (brainInfo.engine !== "postgres") return { folder, engine: brainInfo.engine, databaseEndpoint: null, isRemote: false, canCopy: brainInfo.engine === "pglite", sizeBytes: brainInfo.engine === "pglite" ? measureFolder(folder).sizeBytes : null };
  const url = readJsonObject(brainConfigPath(ctx));
  const endpoint = url.state === "ok" && typeof url.value.database_url === "string" ? databaseEndpointOf(url.value.database_url) : null;
  const isLoopback = !!endpoint && LOOPBACK_HOSTS.has(endpoint.host);
  // An address that cannot be read counts as shared: the screen warns instead of assuming the brain is private
  const isRemote = !endpoint || !isLoopback || (endpoint.port !== null && isTunnelLocalPort(processes, endpoint.port));
  return { folder, engine: brainInfo.engine, databaseEndpoint: endpoint ? `${endpoint.host}${endpoint.port ? `:${endpoint.port}` : ""}` : null, isRemote, canCopy: false, sizeBytes: null };
}

export async function findExistingGbrain(ctx: Ctx, probes: ExistingGbrainProbes = { listProcesses: listProcessCommandLines }): Promise<ExistingGbrainView> {
  const state = readExistingGbrainState(ctx);
  const isFound = isUsersOwnGbrain(ctx);
  const processes = (await probes.listProcesses()) ?? [];
  // gbrain-dock's own server is not "found": only servers someone else started
  const ownServerPid = readServerPid(ctx)?.pid;
  const servers = listServeHttpHolders(processes, [process.pid, ...(ownServerPid ? [ownServerPid] : [])]).map((holder) => ({ pid: holder.pid, port: holder.port }));
  const cli = findGbrainCli(ctx);
  const separate = await planSeparateStart(ctx, servers.flatMap((server) => (server.port === null ? [] : [server.port])), probes.inUse);
  return {
    isFound,
    isPending: isFound && !state,
    choice: state?.choice ?? null,
    enabledJobs: state?.enabledJobs ?? [],
    version: cli ? gbrainVersionFromCli(cli) : null,
    brain: isFound ? describeBrain(ctx, processes) : null,
    servers,
    backgroundJobs: isFound ? await listGbrainBackgroundJobs(ctx, probes.readScheduledTasks) : [],
    connectedTools: isFound ? distinctToolEntries(ctx) : [],
    separate,
  };
}
