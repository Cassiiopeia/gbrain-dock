// POST /api/llm/models: the model list of a provider for the key typed in the form (or the stored one).
// Returns the data to answer with, or undefined when the request is not this route.

import type { ModelList, ModelListRequest } from "../core/llm-models.ts";
import type { EngineAdapter } from "./types.ts";

export async function llmModelsRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: ModelList } | undefined> {
  if (method !== "POST" || pathname !== "/api/llm/models") return undefined;
  return { data: await api.listLlmModels(await readBody<ModelListRequest>()) };
}
