// /api/trials of the UI server: the trial features and what the person chose. Only known ids are accepted.
import { featureViews, isKnownFeature } from "../core/trial-features.ts";
import { highlightRoute } from "./server-highlights.ts";
import type { EngineAdapter } from "./types.ts";

export async function featureRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  if (pathname !== "/api/trials") return highlightRoute(api, method, pathname, readBody);
  if (method === "GET") return { data: featureViews(await api.getFeatureSettings()) };
  if (method !== "POST") return undefined;
  const { id, isEnabled } = await readBody<{ id?: unknown; isEnabled?: unknown }>();
  if (typeof id !== "string" || !isKnownFeature(id) || (isEnabled !== undefined && typeof isEnabled !== "boolean")) throw new Error("unknown feature or wrong value");
  const stored = await api.getFeatureSettings();
  // Without isEnabled the person only saw the introduction.
  // Ids of features that are gone are dropped here: the config refuses them.
  const seen = [...new Set([...stored.seen.filter(isKnownFeature), id])];
  await api.saveFeatureSettings({ seen, choices: isEnabled === undefined ? {} : { [id]: isEnabled } });
  return { data: featureViews(await api.getFeatureSettings()) };
}
