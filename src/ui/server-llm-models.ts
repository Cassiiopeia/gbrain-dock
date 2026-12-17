// POST /api/llm/models: the model list of a provider for the key typed in the form (or the stored one).
// /api/llm/ollama-pull: POST starts the download of an Ollama chat model, GET reads its progress.
// Returns the data to answer with, or undefined when the request is not this route.

import type { ModelListRequest } from "../core/llm-models.ts";
import type { EngineAdapter } from "./types.ts";

export async function llmModelsRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  if (pathname === "/api/llm/ollama-pull") {
    if (method === "GET") return { data: await api.ollamaModelPull() };
    if (method === "POST") return { data: await api.pullOllamaModel(await readBody<{ model: string; baseUrl: string | null }>()) };
  }
  if (method !== "POST" || pathname !== "/api/llm/models") return undefined;
  return { data: await api.listLlmModels(await readBody<ModelListRequest>()) };
}
