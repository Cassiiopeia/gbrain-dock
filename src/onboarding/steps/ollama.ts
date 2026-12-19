// Onboarding step: an Ollama for embeddings (one that answers, one installed on this PC, or the release zip).

import { managesOllama } from "../../core/config.ts";
import { errorMessage } from "../../core/errors.ts";
import { findOllamaExe } from "../../commands/setup-brain.ts";
import { installOllama } from "../../core/ollama-install.ts";
import { probeOllama } from "../../serve/probes.ts";
import type { OnboardingStep } from "../types.ts";
import { m } from "../../core/i18n.ts";

export const ollamaStep: OnboardingStep = {
  id: "ollama",
  label: "Ollama",
  async check(ctx) {
    if (!ctx.config.ai.isEmbeddingEnabled) return { ok: true, detail: m("embedding.off.detail") };
    const probe = await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel);
    if (probe.reachable) return { ok: true, detail: `${m(ctx.config.ollama.remote ? "ollama.09" : "ollama.01", { url: ctx.config.ollama.url })}` };
    if (ctx.config.ollama.remote) return { ok: false, detail: m("ollama.10", { url: ctx.config.ollama.url }) };
    const exe = findOllamaExe(ctx);
    if (exe && managesOllama(ctx.config)) return { ok: true, detail: `${m("ollama.02", { exe })}` };
    return { ok: false, detail: exe ? m("ollama.03", { exe }) : m("ollama.04") };
  },
  async install(ctx, opts = {}) {
    if (!ctx.config.ai.isEmbeddingEnabled) return { ok: true, detail: m("embedding.off.detail") };
    try {
      const result = await installOllama(ctx, { onProgress: opts.onProgress });
      return { ok: true, detail: result.installed ? `${m("ollama.05")}${result.exe}` : result.exe ? `${m("ollama.06")}${result.exe}` : `${m("ollama.07", { url: ctx.config.ollama.url })}` };
    } catch (e) {
      // Reported to the flow, which shows `manual`; a partial download stays for the next attempt.
      return { ok: false, detail: `${m("ollama.08")}${errorMessage(e)}` };
    }
  },
  manual:
    "Download https://github.com/ollama/ollama/releases/latest/download/ollama-windows-amd64.zip, extract it into %LOCALAPPDATA%\\Programs\\Ollama, " +
    "then run gbrain-dock config --set ollama.manage=true --apply so gbrain-dock serve starts it",
};
