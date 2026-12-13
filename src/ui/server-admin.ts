// /api/admin* routes of the UI server, passed to the engine as they are. Returns undefined when the request is not one of them.

import type { AdminViewMethods } from "./types-admin.ts";

export async function adminRoute(api: AdminViewMethods, method: string, pathname: string, search: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  if (pathname !== "/api/admin" && !pathname.startsWith("/api/admin/")) return undefined;
  if (method !== "GET" && method !== "POST") return undefined;
  const path = `${pathname.slice("/api".length)}${search}`;
  return { data: await api.adminRequest(method, path, method === "POST" ? await readBody() : undefined) };
}
