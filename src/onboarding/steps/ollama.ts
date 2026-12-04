// Onboarding step: an Ollama for embeddings (one that answers, one installed on this PC, or the release zip).

import { errorMessage } from "../../core/errors.ts";
import { findOllamaExe } from "../../commands/setup-brain.ts";
import { installOllama } from "../../core/ollama-install.ts";
import { probeOllama } from "../../serve/probes.ts";
import type { OnboardingStep } from "../types.ts";

export const ollamaStep: OnboardingStep = {
  id: "ollama",
  label: "Ollama",
  async check(ctx) {
    const probe = await probeOllama(ctx.config.ollama.url, ctx.config.ollama.embeddingModel, { timeoutMs: 1500 });
    if (probe.reachable) return { ok: true, detail: `실행 중 (${ctx.config.ollama.url})` };
    const exe = findOllamaExe(ctx);
    if (exe && ctx.config.ollama.manage) return { ok: true, detail: `설치됨: ${exe} (pgb가 자동으로 실행)` };
    return { ok: false, detail: exe ? `${exe}가 설치되어 있지만 pgb가 실행하도록 설정되어 있지 않습니다` : "Ollama가 설치되어 있지 않습니다" };
  },
  async install(ctx, opts = {}) {
    try {
      const result = await installOllama(ctx, { onProgress: opts.onProgress });
      return { ok: true, detail: result.installed ? `설치 완료: ${result.exe}` : result.exe ? `이미 설치됨: ${result.exe}` : `이미 실행 중 (${ctx.config.ollama.url})` };
    } catch (e) {
      // Reported to the flow, which shows `manual`; a partial download stays for the next attempt.
      return { ok: false, detail: `설치하지 못했습니다: ${errorMessage(e)}` };
    }
  },
  manual:
    "Download https://github.com/ollama/ollama/releases/latest/download/ollama-windows-amd64.zip, extract it into %LOCALAPPDATA%\\Programs\\Ollama, " +
    "then run gbrain-dock config --set ollama.manage=true --apply so gbrain-dock serve starts it",
};
