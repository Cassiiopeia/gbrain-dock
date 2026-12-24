// Team brains: other people's gbrain servers this PC reads over MCP, next to the local brain. The list (name, address,
// on/off) is in config.json; keys are stored secrets. Nothing is written to a team brain from here and all processing
// stays on this PC.

import { writeLogLine } from "../core/action-log.ts";
import { writeDockConfig } from "../core/config-write.ts";
import { inspectBrain } from "../core/brain.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { hostname } from "node:os";
import { configPath, loadConfig, type TeamBrain } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import type { MemoryItem } from "../core/contract-memory.ts";
import { errorMessage } from "../core/errors.ts";
import { classifyFailure } from "../core/failure-reason.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { redactText } from "../core/redact.ts";
import { deleteSecret, getSecret, hasSecret, setSecret } from "../core/secrets.ts";
import { makeMcpClient, type McpClient } from "../maintenance/mcp-client.ts";
import { isReadThroughCli, makeCliReader } from "../maintenance/mcp-cli.ts";
import { localMcp } from "../maintenance/mcp-local.ts";
import type { MemoryList, MemoryListParams, MemoryPage } from "../core/contract-memory.ts";
import { listMemory, listTeamPages, parseMemoryQuery, readMemoryPage } from "../maintenance/memory-store.ts";
import type { FetchLike } from "../serve/probes.ts";
import { adminSession, ownKey } from "./admin.ts";

/** The id the local brain has in a search; a team brain cannot take it. */
export const LOCAL_BRAIN = "local";
const PROBE_TIMEOUT_MS = 15_000;

export interface BrainView extends TeamBrain {
  hasKey: boolean;
  hasAdminKey: boolean;
}

export interface BrainHit extends MemoryItem {
  brainId: string;
}

export interface BrainSearch {
  hits: BrainHit[];
  /** Brains that did not answer, with why; the others' results are still returned. */
  /** `code` server_off: this PC's server did not answer, so the screen offers to start it. */
  failed: { brainId: string; error: string; code?: string }[];
}

/** The MCP client's text for an answer that turns the key down. */
const REFUSED_KEY = / HTTP 40[13]:/;
const keyName = (id: string) => `brain-${id}-key` as const;
export const adminName = (id: string) => `brain-${id}-admin` as const;

/** The list as saved now: a serve that is already running must see a brain connected a moment ago. */
const saved = (ctx: Ctx): TeamBrain[] => loadConfig(ctx.stateDir).teamBrains;

/** A team member without a store of their own: that is a finished setup, not a missing one. */
export function isJoinOnly(ctx: Ctx): boolean {
  return saved(ctx).length > 0 && !inspectBrain(ctx).initialized;
}

export function listBrains(ctx: Ctx): BrainView[] {
  return saved(ctx).map((brain) => ({ ...brain, hasKey: hasSecret(ctx, keyName(brain.id)), hasAdminKey: hasSecret(ctx, adminName(brain.id)) }));
}

function write(ctx: Ctx, teamBrains: TeamBrain[]): void {
  const file = configPath(ctx.stateDir);
  const read = readJsonObject(file);
  if (read.state === "invalid") throw new DockError("config_invalid", `${file} is invalid: ${read.error}`);
  writeDockConfig(ctx, { ...(read.state === "ok" ? read.value : { version: 1 }), teamBrains });
}

export function findBrain(ctx: Ctx, id: string): TeamBrain {
  const brain = saved(ctx).find((entry) => entry.id === id);
  if (!brain) throw new DockError("not_found", m("brains.unknown", { id }));
  return brain;
}

/** A readable id from the name; names without latin letters get "team", and a taken id gets a number. */
function newId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "team";
  let id = base === LOCAL_BRAIN ? `${base}-team` : base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** `https://host` and `https://host/mcp` mean the same server. */
export function mcpAddress(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    // Not an address at all: the user gets the same message as for a wrong one.
    throw new DockError("bad_request", m("brains.badUrl"));
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) throw new DockError("bad_request", m("brains.badUrl"));
  return parsed.pathname === "/" ? `${trimmed}/mcp` : trimmed;
}

export interface NewBrain {
  name: string;
  url: string;
  /** May be empty when `adminKey` is given: a key for this PC is then issued. */
  key?: string;
  /** The server's admin token: with it this PC can manage members and keys. */
  adminKey?: string;
  /** Name of this PC, kept with the brain. */
  device?: string;
}

/** Saved only after the server answered a search with this key. */
export async function connectBrain(ctx: Ctx, input: NewBrain, fetch?: FetchLike): Promise<BrainView> {
  const name = String(input.name ?? "").trim().slice(0, 60);
  const adminKey = String(input.adminKey ?? "").trim();
  let key = String(input.key ?? "").trim();
  if (!name || !(key || adminKey)) throw new DockError("bad_request", m("brains.needNameAndKey"));
  const url = mcpAddress(String(input.url ?? ""));
  const brains = saved(ctx);
  if (brains.some((brain) => brain.url === url)) throw new DockError("bad_request", m("brains.already"));
  // A wrong admin token is refused here, before anything is saved.
  const owner = adminKey ? await adminSession(url, adminKey, fetch) : null;
  if (!key && owner) key = await ownKey(owner, `gbrain-dock ${hostname()}`);
  try {
    await makeMcpClient({ url, token: key, fetch, timeoutMs: PROBE_TIMEOUT_MS }).callTool("query", { query: "ping", limit: 1 });
  } catch (error) {
    // Turned into a coded error below; the key is masked in case the server echoed it.
    const reason = redactText(errorMessage(error), [key]);
    // The server answered and turned the key down: not the same problem as a server that is away.
    if (REFUSED_KEY.test(reason)) throw new DockError("brain_refused", m("brains.keyRefused"));
    throw new DockError("brain_unreachable", m("brains.unreachable", { error: reason }));
  }
  const id = newId(name, brains.map((brain) => brain.id));
  await setSecret(ctx, keyName(id), key);
  if (adminKey) await setSecret(ctx, adminName(id), adminKey);
  write(ctx, [...brains, { id, name, url, enabled: true, ...(input.device ? { device: input.device } : {}) }]);
  return listBrains(ctx).find((brain) => brain.id === id)!;
}

/** Off: the brain is neither searched nor offered to the AI tools; its keys stay. */
export function setBrainEnabled(ctx: Ctx, id: string, enabled: boolean): BrainView {
  findBrain(ctx, id);
  write(ctx, saved(ctx).map((brain) => (brain.id === id ? { ...brain, enabled } : brain)));
  return listBrains(ctx).find((brain) => brain.id === id)!;
}

export function setBrainTools(ctx: Ctx, id: string, tools: boolean): BrainView {
  findBrain(ctx, id);
  write(ctx, saved(ctx).map((brain) => (brain.id === id ? { ...brain, tools } : brain)));
  return listBrains(ctx).find((brain) => brain.id === id)!;
}

export function removeBrain(ctx: Ctx, id: string): void {
  findBrain(ctx, id);
  deleteSecret(ctx, keyName(id));
  deleteSecret(ctx, adminName(id));
  write(ctx, saved(ctx).filter((brain) => brain.id !== id));
}

/** A team brain read with this PC's key; a refused key or a server that is not answering gets its own words, not the raw one. */
async function teamClient(ctx: Ctx, id: string, fetch?: FetchLike): Promise<McpClient> {
  const client = makeMcpClient({ url: findBrain(ctx, id).url, token: (await getSecret(ctx, keyName(id))) ?? "", fetch, timeoutMs: PROBE_TIMEOUT_MS });
  return {
    ...client,
    async callTool(name, args, options) {
      try {
        return await client.callTool(name, args, options);
      } catch (error) {
        // A refused key and a server that is not answering get their own words; anything else is passed on unchanged
        if (classifyFailure(errorMessage(error)) === "connection") {
          writeLogLine(ctx, "error", "team", `brain=${id} did not answer (${name}): ${errorMessage(error)}`);
          throw new DockError("gbrain_unreachable", m("brains.teamUnreachable", { name: findBrain(ctx, id).name }));
        }
        if (!REFUSED_KEY.test(errorMessage(error))) throw error;
        writeLogLine(ctx, "error", "team", `brain=${id} refused this PC's access key (${name})`);
        throw new DockError("brain_refused", m("brains.keyRevoked"));
      }
    },
  };
}

/** This PC's brain over its own server; a server that is off is told with the next step, not as the raw connection error. */
async function ownClient(ctx: Ctx, fetch?: FetchLike): Promise<McpClient | null> {
  const client = await localMcp(ctx, ctx.config, fetch);
  if (!client) return null;
  return {
    ...client,
    async callTool(name, args, options) {
      try {
        return await client.callTool(name, args, options);
      } catch (error) {
        // Only a server that is not answering gets its own words; anything else is passed on unchanged
        if (classifyFailure(errorMessage(error)) !== "connection") throw error;
        writeLogLine(ctx, "error", "search", `this PC's gbrain server did not answer (${name}): ${errorMessage(error)}`);
        throw new DockError("server_off", m("brains.serverOff"));
      }
    },
  };
}

/** One search over the local brain and the connected team brains; `ids` narrows it. */
export async function searchBrains(ctx: Ctx, q: string, ids?: string[], fetch?: FetchLike): Promise<BrainSearch> {
  const query = parseMemoryQuery({ q });
  const result: BrainSearch = { hits: [], failed: [] };
  if (!query.q) return result;
  const wanted = (id: string) => !ids || ids.includes(id);
  const targets = [...(wanted(LOCAL_BRAIN) ? [LOCAL_BRAIN] : []), ...saved(ctx).filter((brain) => brain.enabled && wanted(brain.id)).map((brain) => brain.id)];
  const answers = await Promise.all(
    targets.map(async (brainId) => {
      try {
        const mcp = brainId === LOCAL_BRAIN ? (isReadThroughCli(ctx) ? makeCliReader(makeGbrainRunner(ctx)) : await ownClient(ctx, fetch)) : await teamClient(ctx, brainId, fetch);
        if (!mcp) throw new Error(m("api.memory.notSetup"));
        const docSources = brainId === LOCAL_BRAIN ? [ctx.config.ingest.source, ...ctx.config.docsFolders.map((folder) => folder.source)] : [];
        const list = await listMemory(mcp, [...new Set(docSources)].filter((source) => source !== "default"), query);
        return list.items.map((item): BrainHit => ({ ...item, brainId, deletable: false }));
      } catch (error) {
        // One brain being away must not hide what the others answered; it is named in the result.
        result.failed.push({ brainId, error: errorMessage(error), ...(error instanceof DockError ? { code: error.code } : {}) });
        return [];
      }
    }),
  );
  // Each brain ranks its own results, so they are interleaved: no brain's hits bury another's.
  for (let i = 0; answers.some((list) => i < list.length); i++) for (const list of answers) if (list[i]) result.hits.push(list[i]);
  return result;
}

/** One page of a team brain in full, read with this PC's key (read only). */
export async function readBrainPage(ctx: Ctx, id: string, slug: string, sourceId: string, fetch?: FetchLike): Promise<MemoryPage> {
  const mcp = await teamClient(ctx, id, fetch);
  const page = await readMemoryPage(mcp, slug, sourceId);
  if (!page) throw new DockError("not_found", m("api.memory.gone"));
  return page;
}

/** The newest pages of one team brain (filter: all, session, worklog), without a search. */
export async function browseBrain(ctx: Ctx, id: string, params: MemoryListParams, fetch?: FetchLike): Promise<MemoryList> {
  const mcp = await teamClient(ctx, id, fetch);
  const list = await listTeamPages(mcp, parseMemoryQuery({ ...params, q: "" }));
  return { items: list.items.map((item) => ({ ...item, brainId: id }) as BrainHit), nextOffset: list.nextOffset };
}
