// Onboarding step: the embedding model (config.ollama.embeddingModel) through ollama pull or registry.ollama.ai.

import { existsSync } from "node:fs";
import { errorMessage } from "../../core/errors.ts";
import { installModel, manifestPath, ollamaModelsDir } from "../../core/ollama-install.ts";
import { probeOllama } from "../../serve/probes.ts";
import type { OnboardingStep } from "../types.ts";

export const modelStep: OnboardingStep = {
  id: "ollama-model",
  label: "임베딩 모델",
  async check(ctx) {
    const model = ctx.config.ollama.embeddingModel;
    const probe = await probeOllama(ctx.config.ollama.url, model, { timeoutMs: 1500 });
    if (probe.model) return { ok: true, detail: `${model} 준비됨 (Ollama에 등록됨)` };
    if (!probe.reachable && existsSync(manifestPath(ollamaModelsDir(ctx), model))) return { ok: true, detail: `${model} 준비됨 (${ollamaModelsDir(ctx)})` };
    return { ok: false, detail: `${model} 모델이 설치되어 있지 않습니다` };
  },
  async install(ctx, opts = {}) {
    try {
      const result = await installModel(ctx, { onProgress: opts.onProgress });
      return { ok: true, detail: `${result.model} 받기 완료 (${result.via}${result.bytes ? `, ${Math.max(1, Math.round(result.bytes / 1_000_000))}MB` : ""})` };
    } catch (e) {
      // Reported to the flow, which shows `manual`.
      return { ok: false, detail: `받지 못했습니다: ${errorMessage(e)}` };
    }
  },
  manual:
    "ollama pull <config.ollama.embeddingModel> once Ollama runs; if registry access is blocked, copy the manifest and blobs from registry.ollama.ai " +
    "into %USERPROFILE%\\.ollama\\models\\manifests\\registry.ollama.ai\\library\\<name>\\<tag> and \\blobs",
};
