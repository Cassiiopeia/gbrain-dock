// LLM provider and company-network settings for the web UI: read, connection test with unsaved form values, save.
// Saving writes config.json through the engine API, stores the key (if one was typed) and applies the choice to the
// brain's chat and expansion models with `setup/apply`, which restarts the gbrain server when its environment changed.

import { brainConfigPath, inspectBrain } from "../core/brain.ts";
import { detectIndent, readJsonObject, readText, writeJsonAtomic } from "../core/fsutil.ts";
import type { OllamaInstallProgress } from "../core/contract.ts";
import { loadConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { isClaudeSignedIn } from "../core/claude-cli.ts";
import { listModels } from "../core/llm-models.ts";
import { applyLlmChoice, effectiveBaseUrl, isProvider, PROVIDERS, testConnection, type ConnectionTest, type LlmChoice } from "../core/llm.ts";
import { netFetch } from "../core/network.ts";
import { getSecret, hasSecret } from "../core/secrets.ts";
import { realSummarizerSpawn, runClaude, type SummarizerSpawn } from "../maintenance/summarizer.ts";
import type { ApiKeyAccess } from "./engine-apikey.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import type { EngineAdapter, LlmForm, LlmState, NetworkSettings } from "./types.ts";
import { m } from "../core/i18n.ts";

export interface LlmDeps {
  /** fetch used by the connection test (tests pass a fake). */
  fetch?: typeof fetch;
  spawn?: SummarizerSpawn;
}

/** Provider names that are words rather than product names alone. */
const PROVIDER_LABEL_KEYS: Partial<Record<string, string>> = { "claude-cli": "shown.provider.claudeCli", "openai-compatible": "shown.provider.openaiCompatible", "google-compatible": "shown.provider.googleCompatible", ollama: "shown.provider.ollama" };

export function providerOptions(): LlmState["providers"] {
  return Object.values(PROVIDERS).map((info) => ({ id: info.id, label: PROVIDER_LABEL_KEYS[info.id] ? m(PROVIDER_LABEL_KEYS[info.id]!) : info.label, group: info.group, needsKey: info.needsKey, needsBaseUrl: info.needsBaseUrl, defaultBaseUrl: info.defaultBaseUrl, exampleModel: info.exampleModel }));
}

/** "No AI": drops the chat and expansion models Dock itself wrote; a value the user set in gbrain stays. True when the file changed. */
function removeBrainLlm(ctx: Ctx, previous: ReturnType<typeof loadConfig>): boolean {
  const path = brainConfigPath(ctx);
  const read = readJsonObject(path);
  if (read.state !== "ok") return false;
  const written = [previous.ai.chatModel, previous.ai.expansionModel];
  const keys = ["chat_model", "expansion_model"].filter((key) => written.includes(String(read.value[key] ?? "")));
  if (!keys.length) return false;
  for (const key of keys) delete read.value[key];
  writeJsonAtomic(path, read.value, { indent: detectIndent(readText(path)) });
  return true;
}

export function networkView(config: ReturnType<typeof loadConfig>): NetworkSettings {
  return {
    proxy: config.network.proxy,
    noProxy: config.network.noProxy,
    verifyTls: config.network.verifyTls,
    caFile: config.paths.caFile,
    npmRegistry: config.network.npmRegistry,
    ollamaReleaseUrl: config.ollama.releaseUrl,
    ollamaUrl: config.ollama.url,
    ollamaRemote: config.ollama.remote,
    gbrainSource: config.gbrain.installSource,
    bunPath: config.paths.bun,
    gbrainCliPath: config.paths.gbrainCli,
    ollamaPath: config.paths.ollama,
    ollamaManage: config.ollama.manage,
  };
}

function choiceOf(form: LlmForm): LlmChoice {
  if (!isProvider(form.provider)) throw new EngineCallError("bad_request", m("engine-llm.01"));
  if (typeof form.model !== "string" || !form.model.trim()) throw new EngineCallError("bad_request", m("engine-llm.02"));
  return { provider: form.provider, baseUrl: form.baseUrl ?? "", model: form.model, claudeBin: form.claudeBin ?? null };
}

export function llmMethods(ctx: Ctx, calls: EngineCalls, apiKey: ApiKeyAccess, deps: LlmDeps = {}): Pick<EngineAdapter, "getLlm" | "testLlm" | "saveLlm" | "listLlmModels" | "pullOllamaModel" | "ollamaModelPull"> {
  async function state(): Promise<LlmState> {
    const config = loadConfig(ctx.stateDir);
    const hasApiKey = hasSecret(ctx, "api-key");
    const isSignedIn = await isClaudeSignedIn({ ...ctx, config });
    return {
      provider: isProvider(config.ai.provider) ? config.ai.provider : null,
      baseUrl: config.ai.provider === "ollama" ? config.ollama.url : config.ai.baseUrl,
      effectiveBaseUrl: effectiveBaseUrl(config),
      model: config.ai.model,
      claudeBin: config.ai.claudeBin,
      hasApiKey,
      apiKeyMasked: hasApiKey ? await apiKey.masked() : null,
      // The subscription is offered only when claude is signed in; a choice already saved stays listed.
      providers: providerOptions().filter((option) => option.id !== "claude-cli" || config.ai.provider === "claude-cli" || isSignedIn),
      network: networkView(config),
    };
  }

  return {
    getLlm: state,

    listLlmModels: (request) => listModels(ctx, request, { fetch: deps.fetch }),

    async pullOllamaModel(request) {
      if (typeof request.model !== "string" || !request.model.trim()) throw new EngineCallError("bad_request", m("engine-llm.02"));
      await calls.call("POST", "/ollama/model/install", request);
      return { queued: true };
    },

    ollamaModelPull: async () => (await calls.call<{ install: OllamaInstallProgress | null }>("GET", "/ollama")).install,

    async testLlm(form): Promise<ConnectionTest> {
      const config = structuredClone(loadConfig(ctx.stateDir));
      try {
        applyLlmChoice(config, choiceOf(form));
      } catch (e) {
        // A bad base URL or empty model is a form error, shown like a failed test.
        if (e instanceof EngineCallError) throw e;
        throw new EngineCallError("bad_request", (e as Error).message);
      }
      // A key typed in the form is tested before it is saved; otherwise the stored key is used.
      const typed = typeof form.apiKey === "string" ? form.apiKey.trim() : "";
      const key = typed || (await getSecret(ctx, "api-key").catch(() => null));
      const spawn = deps.spawn ?? realSummarizerSpawn;
      return testConnection(config, key, { fetch: netFetch(config, deps.fetch ?? fetch), runClaude: (prompt, opts) => runClaude({ ...ctx, config }, spawn, prompt, opts) });
    },

    async saveLlm(form) {
      if (form.provider === null) {
        const previous = loadConfig(ctx.stateDir);
        await calls.putConfig({ ai: { provider: null, baseUrl: "", model: "", claudeBin: previous.ai.claudeBin, chatModel: "", expansionModel: "" } });
        if (removeBrainLlm(ctx, previous)) await calls.call("POST", "/server/restart");
        return state();
      }
      const choice = choiceOf(form);
      const next = applyLlmChoice(structuredClone(loadConfig(ctx.stateDir)), choice);
      const typed = typeof form.apiKey === "string" ? form.apiKey.trim() : "";
      if (PROVIDERS[choice.provider].needsKey && !typed && !hasSecret(ctx, "api-key")) throw new EngineCallError("bad_request", m("engine-llm.03"));
      await calls.putConfig({
        ai: { provider: next.ai.provider, baseUrl: next.ai.baseUrl, model: next.ai.model, claudeBin: next.ai.claudeBin, chatModel: next.ai.chatModel, expansionModel: next.ai.expansionModel },
        ollama: { url: next.ollama.url },
      });
      if (typed) await calls.call("PUT", "/secrets/api-key", { value: typed });
      // Before the brain exists the onboarding flow creates it with these settings; afterwards setup/apply brings the
      // brain's chat_model, expansion_model and base URL in line and restarts gbrain when needed.
      if (!inspectBrain(ctx).initialized) return state();
      const applied = await calls.callRaw("POST", "/setup/apply", {});
      if (!applied.ok && applied.code !== "up_to_date") throw new EngineCallError(applied.code, applied.error?.message ?? applied.code);
      return state();
    },
  };
}
