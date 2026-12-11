// /api/backfill* routes of the UI server: preview, start, progress and stop of the import of past conversations.
// Returns the data to answer with, or undefined when the request is not a backfill route.

import type { BackfillStartRequest } from "../core/contract-backfill.ts";
import type { EngineAdapter } from "./types.ts";

export async function backfillRoute(api: EngineAdapter, method: string, pathname: string, query: URLSearchParams, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/backfill/preview":
      return { data: await api.getBackfillPreview({ profiles: query.getAll("profile"), from: query.get("from") || undefined, to: query.get("to") || undefined }) };
    case "POST /api/backfill/start":
      return { data: await api.startBackfill(await readBody<BackfillStartRequest>()) };
    case "POST /api/backfill/retry":
      await readBody<Record<string, never>>();
      return { data: await api.retryBackfillFailures() };
    case "GET /api/backfill/progress":
      return { data: await api.getBackfillProgress() };
    case "POST /api/backfill/stop":
      return { data: await api.stopBackfill() };
    default:
      return undefined;
  }
}
