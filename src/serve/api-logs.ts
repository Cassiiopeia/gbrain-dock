// Engine API routes of the log view: the merged log (cursor pages), the file list, opening the folder, whether anything
// went wrong lately (the menu's red dot) and the support export (a zip stream).

import { rmSync } from "node:fs";
import type { Ctx } from "../core/context.ts";
import { ok, DockError } from "../core/contract.ts";
import type { FolderOpener } from "../core/open-folder.ts";
import { getSecret } from "../core/secrets.ts";
import { exportLogs } from "../logs/export.ts";
import { listLogFiles } from "../logs/files.ts";
import { lastProblemAt, queryLogs, type LogQuery } from "../logs/merge.ts";
import { LEVEL_ORDER, type LogLevel } from "../logs/parse.ts";
import { LOG_SOURCE_IDS } from "../logs/sources.ts";
import type { RouteHandler } from "./api-system.ts";

export interface LogRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  openFolder: FolderOpener;
  /** The UI session token: a log line holding it is masked in the export. */
  token: string;
  /** What the export's diagnostics.json adds (status, doctor ...). */
  diagnostics: () => Promise<Record<string, unknown>>;
}

/** A time given as epoch milliseconds or an ISO text; undefined when absent. */
function parseTime(value: string | null, name: string): number | undefined {
  if (value === null || value === "") return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  if (Number.isNaN(ms)) throw new DockError("bad_request", `${name} must be epoch milliseconds or an ISO time`);
  return ms;
}

export function parseLogQuery(url: URL): LogQuery {
  const params = url.searchParams;
  const level = params.get("level");
  if (level && !Object.hasOwn(LEVEL_ORDER, level.toUpperCase())) throw new DockError("bad_request", "level is DEBUG, INFO, WARN or ERROR");
  const order = params.get("order");
  if (order && order !== "asc" && order !== "desc") throw new DockError("bad_request", "order is asc or desc");
  const sources = (params.get("sources") ?? "").split(",").filter(Boolean);
  const unknown = sources.find((id) => !(LOG_SOURCE_IDS as readonly string[]).includes(id));
  if (unknown) throw new DockError("bad_request", `unknown log source ${unknown}`);
  const limit = Number(params.get("limit"));
  return {
    limit: limit > 0 ? limit : undefined,
    cursor: params.get("cursor"),
    order: (order as LogQuery["order"]) ?? undefined,
    sources,
    minLevel: level ? (level.toUpperCase() as LogLevel) : undefined,
    since: parseTime(params.get("since"), "since"),
    until: parseTime(params.get("until"), "until"),
    text: params.get("q") ?? undefined,
  };
}

export function logRoutes(deps: LogRouteDeps): Record<string, RouteHandler> {
  return {
    "GET /logs/merged": async (_req, url) => ok("logs", "status", queryLogs(deps.requestCtx(false), parseLogQuery(url))),
    "GET /logs/files": async () => ok("logs", "status", listLogFiles(deps.requestCtx(false))),
    "POST /logs/open": async () => {
      const folder = listLogFiles(deps.requestCtx(false)).dir;
      deps.openFolder(folder);
      return ok("logs", "applied", { opened: folder }, { apply: true });
    },
    "GET /logs/problem": async (_req, url) => {
      const since = parseTime(url.searchParams.get("since"), "since") ?? Date.now() - 24 * 3_600_000;
      const at = lastProblemAt(deps.requestCtx(false), since);
      return ok("logs", "status", { lastErrorAt: at === null ? null : new Date(at).toISOString() });
    },
  };
}

/** Routes that answer with a file instead of a JSON result. */
export function logStreamRoutes(deps: LogRouteDeps): Record<string, (req: Request, url: URL) => Promise<Response>> {
  return {
    "POST /logs/export": async () => {
      const ctx = deps.requestCtx(false);
      const secrets = async () => [await getSecret(ctx, "api-key"), await getSecret(ctx, "mcp-token"), await getSecret(ctx, "update-token"), deps.token];
      const { path, filename } = await exportLogs(ctx, { diagnostics: deps.diagnostics, secrets });
      const remove = () => rmSync(path, { force: true, maxRetries: 5, retryDelay: 100 });
      const reader = Bun.file(path).stream().getReader();
      // The zip is deleted when the last byte was handed over or the receiver went away.
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const chunk = await reader.read();
          if (chunk.done) {
            controller.close();
            remove();
          } else controller.enqueue(chunk.value);
        },
        cancel() {
          void reader.cancel().finally(remove);
        },
      });
      return new Response(body, { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" } });
    },
  };
}

