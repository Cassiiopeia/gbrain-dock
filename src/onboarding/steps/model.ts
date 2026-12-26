// Onboarding step: the embedding model (config.ollama.embeddingModel) through ollama pull or registry.ollama.ai.

import { join } from "node:path";
import { existsSync } from "node:fs";
import { errorMessage } from "../../core/errors.ts";
import { installModel, manifestPath, ollamaModelsDir, parseModelName } from "../../core/ollama-install.ts";
import { probeOllama } from "../../serve/probes.ts";
import type { OnboardingStep } from "../types.ts";
import { m } from "../../core/i18n.ts";

export const modelStep: OnboardingStep = {
  id: "ollama-model",
  get label() {
    return m("model.01");
  },
  async check(ctx) {
    if (!ctx.config.ai.isEmbeddingEnabled) return { ok: true, detail: m("embedding.off.detail") };
    const model = ctx.config.ollama.embeddingModel;
    const probe = await probeOllama(ctx.config.ollama.url, model);
    if (probe.model) return { ok: true, detail: `${model} ${m("model.02")}` };
    if (!probe.reachable && !ctx.config.ollama.remote && existsSync(manifestPath(ollamaModelsDir(ctx), model))) return { ok: true, detail: `${model} ${m("model.03", { ctx: ollamaModelsDir(ctx) })}` };
    if (ctx.config.ollama.remote && probe.reachable) return { ok: false, detail: `${model} ${m("model.07", { url: ctx.config.ollama.url })}` };
    return { ok: false, detail: `${model} ${m("model.04")}` };
  },
  async install(ctx, opts = {}) {
    if (!ctx.config.ai.isEmbeddingEnabled) return { ok: true, detail: m("embedding.off.detail") };
    try {
      const result = await installModel(ctx, { onProgress: opts.onProgress });
      return { ok: true, detail: `${result.model} ${m("model.05")}${result.via}${result.bytes ? `, ${Math.max(1, Math.round(result.bytes / 1_000_000))}MB` : ""})` };
    } catch (e) {
      // Reported to the flow, which shows `manual`.
      return { ok: false, detail: `${m("model.06")}${errorMessage(e)}` };
    }
  },
  manual: (ctx) => {
    const { name, tag } = parseModelName(ctx.config.ollama.embeddingModel);
    const models = ollamaModelsDir(ctx);
    return m("manual.model", { model: ctx.config.ollama.embeddingModel, name: `${name}:${tag}`, manifest: join(models, "manifests", "registry.ollama.ai", "library", name, tag), blobs: join(models, "blobs") });
  },
};
