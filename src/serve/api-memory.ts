// Engine API routes of the memory screen: search and listing of what gbrain holds, one page's text, and deleting one
// page or one fact. It goes through the gbrain MCP with the stored MCP token; a gbrain used as is is read through its CLI.

import type { Ctx } from "../core/context.ts";
import { ok, DockError } from "../core/contract.ts";
import type { MemoryDeleteRequest } from "../core/contract-memory.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { m } from "../core/i18n.ts";
import type { AppLog } from "../core/app-log.ts";
import type { McpClient } from "../maintenance/mcp-client.ts";
import { isReadThroughCli, makeCliReader } from "../maintenance/mcp-cli.ts";
import { localMcp } from "../maintenance/mcp-local.ts";
import { recordSearch } from "../metrics/collect.ts";
import { deleteMemory, listMemory, parseMemoryQuery, readMemoryPage } from "../maintenance/memory-store.ts";
import { WRITE_SOURCE } from "../maintenance/memory-text.ts";
import { body, type RouteHandler } from "./api-system.ts";
import type { FetchLike } from "./probes.ts";

export interface MemoryRouteDeps {
  /** A fresh view of config.json for this request. */
  requestCtx: (apply: boolean) => Ctx;
  fetch?: FetchLike;
  log?: AppLog;
  gbrain?: (ctx: Ctx) => GbrainRunner;
}

/** gbrain's answer; a stopped server or a missing token is told in words the screen can show. */
async function withMcp<T>(deps: MemoryRouteDeps, work: (mcp: McpClient, docSources: string[]) => Promise<T>): Promise<T> {
  const ctx = deps.requestCtx(false);
  const mcp = isReadThroughCli(ctx) ? makeCliReader((deps.gbrain ?? makeGbrainRunner)(ctx)) : await localMcp(ctx, ctx.config, deps.fetch);
  if (!mcp) throw new DockError("gbrain_unreachable", m("api.memory.notSetup"), m("api.memory.notSetupHint"));
  const docSources = [...new Set([ctx.config.ingest.source, ...ctx.config.docsFolders.map((folder) => folder.source)])].filter((source) => source !== WRITE_SOURCE);
  try {
    return await work(mcp, docSources);
  } catch (error) {
    // A coded error passes through; a transport or gbrain failure shows one sentence on the screen and its cause goes to the log.
    if (error instanceof DockError) throw error;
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
      const isKeptAsIs = isReadThroughCli(deps.requestCtx(false));
      return ok("memory", "status", isKeptAsIs ? { ...found, items: found.items.map((item) => ({ ...item, deletable: false, isKeptAsIs })) } : found);
    },
    "GET /memory/page": async (_req, url) => {
      const slug = url.searchParams.get("slug") ?? "";
      if (!slug) throw new DockError("bad_request", "slug is required");
      const page = await withMcp(deps, (mcp) => readMemoryPage(mcp, slug, url.searchParams.get("source") || WRITE_SOURCE));
      if (!page) throw new DockError("not_found", m("api.memory.gone"));
      return ok("memory", "status", page);
    },
    "POST /memory/delete": async (req) => {
      const request = await body<MemoryDeleteRequest>(req);
      const result = await withMcp(deps, (mcp) => deleteMemory(mcp, request));
      deps.log?.info("memory", `deleted ${result.deleted} ${result.id}`);
      return ok("memory", "applied", result, { apply: true });
    },
  };
}
