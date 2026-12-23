// /api/folders* routes of the UI server: the registered docs folders, their actions and the folder discovery.
// Returns the data to answer with, or undefined when the request is not a folder route.

import type { AddFoldersRequestItem, EngineAdapter } from "./types.ts";

export async function folderRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  if (!pathname.startsWith("/api/folders")) return undefined;
  const route = `${method} ${pathname}`;
  switch (route) {
    case "GET /api/folders":
      return { data: await api.listFolders() };
    case "POST /api/folders":
      {
      const request = await readBody<{ path: string; hasConfirmedInternalFolder?: boolean }>();
      return { data: await api.addFolder(request.path, { hasConfirmedInternalFolder: request.hasConfirmedInternalFolder === true }) };
    }
    case "DELETE /api/folders":
      return { data: await api.removeFolder((await readBody<{ path: string }>()).path) };
    case "POST /api/folders/ingest":
      {
      const body = await readBody<{ path?: string; isWhenFree?: boolean }>();
      return { data: await api.ingestFolder(body.path, { isWhenFree: body.isWhenFree === true }) };
    }
    case "POST /api/folders/open":
      return { data: await api.openFolder((await readBody<{ path: string }>()).path) };
    case "POST /api/folders/discover": {
      const body = await readBody<{ ai?: boolean }>();
      return { data: await api.startDiscover(typeof body.ai === "boolean" ? { ai: body.ai } : undefined) };
    }
    case "GET /api/folders/discover":
      return { data: await api.getDiscover() };
    case "DELETE /api/folders/discover":
      return { data: await api.cancelDiscover() };
    case "POST /api/folders/discover/retry-ai":
      return { data: await api.retryDiscoverAi() };
    case "POST /api/folders/add-many":
      return { data: await api.addFolders((await readBody<{ items: AddFoldersRequestItem[] }>()).items) };
    default:
      return undefined;
  }
}
