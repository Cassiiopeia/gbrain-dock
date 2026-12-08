// Mock LLM provider methods for the standalone UI dev server (--mock).

import { maskSecret } from "../../core/redact.ts";
import { providerOptions } from "../engine-llm.ts";
import type { EngineAdapter, LlmForm, LlmState } from "../types.ts";
import type { MockState } from "./store.ts";
import { pushLog } from "./store.ts";

/** Mock LLM choice: a model name containing "fail" fails the connection test. */
export function mockLlmMethods(state: MockState): Pick<EngineAdapter, "getLlm" | "testLlm" | "saveLlm"> {
  // Starts configured, matching the stored API key and the finished setup the other mock fixtures show.
  let choice: { provider: LlmForm["provider"] | null; baseUrl: string; model: string; claudeBin: string | null } = { provider: "anthropic", baseUrl: "", model: "claude-haiku-5-5", claudeBin: null };
  const view = async (): Promise<LlmState> => {
    const info = choice.provider ? providerOptions().find((p) => p.id === choice.provider) : null;
    return {
      ...choice,
      effectiveBaseUrl: choice.baseUrl || info?.defaultBaseUrl || null,
      hasApiKey: !!state.storedApiKey,
      apiKeyMasked: state.storedApiKey ? maskSecret(state.storedApiKey) : null,
      providers: providerOptions(),
      network: state.settings.network,
    };
  };
  return {
    getLlm: view,
    async testLlm(form) {
      const ok = !form.model.includes("fail");
      return { ok, provider: form.provider, model: form.model, baseUrl: form.baseUrl || null, detail: ok ? "OK" : "HTTP 401 from mock: invalid key", ms: 42 };
    },
    async saveLlm(form) {
      choice = { provider: form.provider, baseUrl: form.baseUrl ?? "", model: form.model, claudeBin: form.claudeBin ?? null };
      if (form.apiKey) {
        state.storedApiKey = form.apiKey;
        state.settings.hasApiKey = true;
        state.settings.apiKeyMasked = maskSecret(form.apiKey);
      }
      pushLog(state, "info", "settings", `LLM provider set to ${form.provider} (${form.model})`);
      return view();
    },
  };
}
