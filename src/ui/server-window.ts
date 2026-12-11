// /api/window/open route of the UI server: the dashboard's "Open in app window" button.
// Returns the data to answer with, or undefined when the request is not that route.

import type { EngineAdapter } from "./types.ts";

export async function windowRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  if (method !== "POST" || pathname !== "/api/window/open") return undefined;
  await readBody<Record<string, never>>();
  return { data: await api.openAppWindow() };
}
