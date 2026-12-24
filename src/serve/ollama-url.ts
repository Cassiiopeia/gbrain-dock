// Ollama addresses: OLLAMA_HOST from the configured URL, gbrain's base URL, the installed-model check and saving a moved URL.

import { writeDockConfig } from "../core/config-write.ts";
import { fixedSetting } from "../core/custom-setup.ts";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { configPath } from "../core/config.ts";
import { hasOllamaModel } from "./probes.ts";

/** OLLAMA_HOST value (host:port) for the configured Ollama URL. */
export function ollamaHostFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    return `${parsed.hostname || "127.0.0.1"}:${port}`;
  } catch {
    // An unparsable URL falls back to Ollama's own default address.
    return "127.0.0.1:11434";
  }
}

/** Installed when a tag equals the model, or is the model with any tag (`embeddinggemma:latest`, `embeddinggemma:300m`). */
export function isOllamaModelInstalled(models: string[], model: string): boolean {
  return hasOllamaModel(models, model) || models.some((name) => name.startsWith(`${model}:`));
}

/** gbrain's Ollama base URL (OpenAI-compatible /v1) for an Ollama URL. */
export function gbrainOllamaBaseUrl(url: string): string {
  return `${url.replace(/\/+$/, "")}/v1`;
}

/** Saves ollama.cpuOnly for this PC (config.json) and applies it to the running config. */
export function saveOllamaCpuOnly(ctx: Ctx): void {
  if (fixedSetting(ctx.stateDir, "ollama.cpuOnly")) return;
  ctx.config.ollama.cpuOnly = true;
  const dockFile = configPath(ctx.stateDir);
  const dock = readJsonObject(dockFile);
  const dockConfig = dock.state === "ok" ? dock.value : { version: 1 };
  const ollama = (dockConfig.ollama && typeof dockConfig.ollama === "object" ? dockConfig.ollama : {}) as Record<string, unknown>;
  writeDockConfig(ctx, { ...dockConfig, ollama: { ...ollama, cpuOnly: true } });
}

/** Save a moved Ollama URL: gbrain-dock config.json, the running ctx, and gbrain's file-plane provider_base_urls.ollama. */
export function saveOllamaUrl(ctx: Ctx, url: string): void {
  if (fixedSetting(ctx.stateDir, "ollama.url")) return;
  ctx.config.ollama.url = url;
  const dockFile = configPath(ctx.stateDir);
  const dock = readJsonObject(dockFile);
  const dockConfig = dock.state === "ok" ? dock.value : { version: 1 };
  const ollama = (dockConfig.ollama && typeof dockConfig.ollama === "object" ? dockConfig.ollama : {}) as Record<string, unknown>;
  writeDockConfig(ctx, { ...dockConfig, ollama: { ...ollama, url } });
  const brainFile = join(ctx.gbrainHome, ".gbrain", "config.json");
  const brain = readJsonObject(brainFile);
  if (brain.state !== "ok") return;
  const urls = (brain.value.provider_base_urls && typeof brain.value.provider_base_urls === "object" ? brain.value.provider_base_urls : {}) as Record<string, unknown>;
  writeJsonAtomic(brainFile, { ...brain.value, provider_base_urls: { ...urls, ollama: gbrainOllamaBaseUrl(url) } });
}
