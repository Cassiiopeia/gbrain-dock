// /api/activity* and /api/metrics routes of the UI server: the activity list and performance card of the dashboard.
// Returns the data to answer with, or undefined when the request is not one of them.

import { m } from "../core/i18n.ts";
import type { EngineAdapter } from "./types.ts";

export async function activityRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/activity":
      return { data: await api.getActivity() };
    case "POST /api/activity/stop": {
      const { id } = await readBody<{ id?: unknown }>();
      if (typeof id !== "string") throw new Error(m("server-routes.id"));
      return { data: await api.stopActivity(id) };
    }
    case "GET /api/metrics":
      return { data: await api.getMetrics() };
    default:
      return undefined;
  }
}
