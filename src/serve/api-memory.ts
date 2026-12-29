// Engine API routes of the memory screen: search and listing of what gbrain holds, one page's text, and deleting one
// page or one fact, and documents whose file is gone. It goes through the gbrain MCP with the stored MCP token; a gbrain used as is is read through its CLI.

import { isBrainDatabaseOff } from "../database/private-server.ts";
import type { Ctx } from "../core/context.ts";
import { ok, DockError } from "../core/contract.ts";
import { brainDir, inspectBrain, isKeywordOnlyBrain } from "../core/brain.ts";
import { withSavedConfig } from "../core/context.ts";
import type { OrphanRequest } from "../core/contract-orphans.ts";
import type { MaintenanceQueue } from "./queue.ts";
import type { MemoryDeleteRequest, MemoryHome, MemoryItem } from "../core/contract-memory.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import type { AppLog } from "../core/app-log.ts";
import type { McpClient } from "../maintenance/mcp-client.ts";
import { isReadThroughCli, makeCliReader } from "../maintenance/mcp-cli.ts";
import { localMcp } from "../maintenance/mcp-local.ts";
import { recordSearch } from "../metrics/collect.ts";
import { deleteMemory, listMemory, parseMemoryQuery, readMemoryPage } from "../maintenance/memory-store.ts";
import { deleteOrphans, restoreOrphans, scanOrphans } from "../maintenance/orphan-docs.ts";
import { WRITE_SOURCE } from "../maintenance/memory-text.ts";
import { body, type RouteHandler } from "./api-system.ts";
import { isBrainBusy, waitForBrain } from "./brain-holder.ts";
import { probeHealth, type FetchLike } from "./probes.ts";
import { readBrainHolderOrUserServer } from "./user-server-holder.ts";

const HOME_RECENT = 5;
const asKept = (item: MemoryItem): MemoryItem => ({ ...item, deletable: false, isKeptAsIs: true });

export interface MemoryRouteDeps {
  /** A fresh view of config.json for this request. */
  requestCtx: (apply: boolean) => Ctx;
  fetch?: FetchLike;
  log?: AppLog;
  gbrain?: (ctx: Ctx) => GbrainRunner;
  /** Deleting and restoring documents needs the brain to itself. */
  queue?: MaintenanceQueue;
}

/** Runs gbrain CLI work on documents with the server stopped; refused while other work holds or waits for the brain. */
async function withBrain<T>(deps: MemoryRouteDeps, label: string, work: (ctx: Ctx, gbrain: GbrainRunner) => Promise<T>): Promise<T> {
  const ctx = deps.requestCtx(true);
  if (!deps.queue || isReadThroughCli(ctx)) throw new DockError("gbrain_not_managed", m("orphans.unsupported"));
  if (isBrainDatabaseOff(ctx)) throw new DockError("gbrain_unreachable", m("database.offByUser"));
  const { running, queued } = deps.queue.snapshot();
  if (running || queued.length) throw new DockError("brain_busy", m("api.memory.busyGbrain"));
  return deps.queue.submit({ kind: "gbrain_cli", label, run: () => work(ctx, (deps.gbrain ?? makeGbrainRunner)(ctx)) }).result;
}

/** gbrain's answer; a stopped server or a missing token is told in words the screen can show. */
async function withMcp<T>(deps: MemoryRouteDeps, work: (mcp: McpClient, docSources: string[]) => Promise<T>): Promise<T> {
  const ctx = deps.requestCtx(false);
  // Turned off by the person: said as that, not as a read that failed
  if (isBrainDatabaseOff(ctx)) throw new DockError("gbrain_unreachable", m("database.offByUser"));
  const isKept = isReadThroughCli(ctx);
  const inUse = () => new DockError("brain_busy", m("api.memory.busyGbrain"));
  if (isKept && !(await waitForBrain(ctx))) throw inUse();
  const mcp = isKept ? makeCliReader((deps.gbrain ?? makeGbrainRunner)(ctx)) : await localMcp(ctx, ctx.config, deps.fetch);
  if (!mcp) throw new DockError("gbrain_unreachable", m("api.memory.notSetup"), m("api.memory.notSetupHint"));
  const docSources = [...new Set([ctx.config.ingest.source, ...ctx.config.docsFolders.map((folder) => folder.source)])].filter((source) => source !== WRITE_SOURCE);
  try {
    return await work(mcp, docSources);
  } catch (error) {
    // A coded error passes through; a transport or gbrain failure shows one sentence on the screen and its cause goes to the log.
    if (error instanceof DockError) throw error;
    if (isKept && (isBrainBusy(ctx) || /pglite_busy/.test(errorMessage(error)))) throw inUse();
    deps.log?.warn("memory", errorMessage(error));
    throw new DockError("gbrain_unreachable", m("api.memory.unreadable"), m("api.memory.unreadableHint"));
  }
}

export function memoryRoutes(deps: MemoryRouteDeps): Record<string, RouteHandler> {
  return {
    "GET /memory": async (_req, url) => {
      const query = parseMemoryQuery(Object.fromEntries(url.searchParams));
      const started = performance.now();
      const found = await withMcp(deps, (mcp, docSources) => listMemory(mcp, docSources, query));
      if (query.q) recordSearch(performance.now() - started);
      const ctx = deps.requestCtx(false);
      const answer = { ...found, isKeywordOnly: isKeywordOnlyBrain(ctx) };
      return ok("memory", "status", isReadThroughCli(ctx) ? { ...answer, items: found.items.map(asKept) } : answer);
    },
    "GET /memory/own": async () => {
      const ctx = withSavedConfig(deps.requestCtx(false));
      if (!isReadThroughCli(ctx)) throw new DockError("not_found", m("api.memory.notSetup"));
      // One gbrain call after the other: without a server of the user's, a second one would wait for the brain's lock
      const read = withMcp(deps, async (mcp, docSources) => {
        const stats = (await mcp.callTool("get_stats", {})) as { page_count?: number } | null;
        const list = await listMemory(mcp, docSources, parseMemoryQuery({}));
        return { isBusy: false, pages: Number(stats?.page_count) || 0, recent: list.items.slice(0, HOME_RECENT).map(asKept) };
      });
      const found = await read.catch((error) => {
        if (error instanceof DockError && error.code === "brain_busy") return { isBusy: true, pages: null, recent: [] };
        throw error;
      });
      const brain = inspectBrain(ctx);
      const holder = await readBrainHolderOrUserServer(ctx, []);
      const home: MemoryHome = { ...found, brain: brain.databasePath ?? (brain.engine === "postgres" ? "Postgres" : brainDir(ctx)), isServerOn: Boolean(holder?.isServe) || (await probeHealth(ctx.config.port, { host: ctx.config.bind, timeoutMs: 1500 })).ok };
      return ok("memory", "status", home);
    },
    "GET /memory/page": async (_req, url) => {
      const slug = url.searchParams.get("slug") ?? "";
      if (!slug) throw new DockError("bad_request", "slug is required");
      const page = await withMcp(deps, (mcp) => readMemoryPage(mcp, slug, url.searchParams.get("source") || WRITE_SOURCE));
      if (!page) throw new DockError("not_found", m("api.memory.gone"));
      return ok("memory", "status", page);
    },
    "POST /memory/orphans/scan": async () => ok("memory", "status", await withBrain(deps, "find documents without a file", scanOrphans)),
    "POST /memory/orphans/delete": async (req) => {
      const request = await body<OrphanRequest>(req);
      const result = await withBrain(deps, "delete documents without a file", (ctx, gbrain) => deleteOrphans(ctx, gbrain, request, (line) => deps.log?.info("memory", line)));
      return ok("memory", "applied", result, { apply: true });
    },
    "POST /memory/orphans/restore": async (req) => {
      const request = await body<OrphanRequest>(req);
      const result = await withBrain(deps, "restore documents", (ctx, gbrain) => restoreOrphans(ctx, gbrain, request, (line) => deps.log?.info("memory", line)));
      return ok("memory", "applied", result, { apply: true });
    },
    "POST /memory/delete": async (req) => {
      const request = await body<MemoryDeleteRequest>(req);
      const result = await withMcp(deps, (mcp) => deleteMemory(mcp, request));
      deps.log?.info("memory", `deleted ${result.deleted} ${result.id}`);
      return ok("memory", "applied", result, { apply: true });
    },
  };
}
