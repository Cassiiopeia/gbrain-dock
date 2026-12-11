// /api/activity* routes of the UI server: the activity list of the dashboard and the stop of one row.
// Returns the data to answer with, or undefined when the request is not an activity route.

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
    default:
      return undefined;
  }
}
