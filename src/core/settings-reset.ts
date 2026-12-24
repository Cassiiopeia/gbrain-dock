// "Reset settings to defaults": only the preference keys below. Document folders, keys and tokens, certificate and program
// paths, the AI model and Ollama, gbrain engine settings and every stored file are not in the list, so they are never touched.

import { writeDockConfig } from "./config-write.ts";
import { fixedSetting } from "./custom-setup.ts";
import { copyFileSync, existsSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { applyConfigPatch } from "../commands/config.ts";
import { configPath, DEFAULT_CONFIG, loadConfig } from "./config.ts";
import type { Ctx } from "./context.ts";
import { DockError } from "./contract.ts";
import { detectIndent, getPointer, readJsonObject, readText, setPointer, stamp, writeJsonAtomic } from "./fsutil.ts";
import { setLanguage } from "./i18n.ts";

export const RESETTABLE_SETTINGS = [
  "language", "port", "uiPort", "agentGuide.settings",
  "capture.sessions", "capture.maskSecrets", "capture.shouldSkipNonConversations",
  "recall.enabled", "recall.mode", "recall.limit", "recall.timeoutMs", "recall.pauseSeconds", "recall.snippetChars", "recall.minPromptChars",
  "summarize.enabled", "summarize.onStart", "summarize.everyMinutes", "summarize.parallel", "summarize.timeoutSeconds", "summarize.retentionDays", "summarize.maxTranscriptChars",
  "schedule.enabled", "schedule.days", "schedule.times",
  "update.check", "update.auto", "update.checkIntervalHours", "update.source",
  "network.proxy", "network.noProxy", "network.verifyTls", "network.npmRegistry",
  "ingest.workers", "ingest.importTimeoutMinutes", "ingest.embedTimeoutMinutes", "ingest.stallMinutes",
  "logs.retentionDays", "logs.exportSources",
  "metrics.intervalMinutes", "metrics.keepDays", "metrics.warn.serverMs", "metrics.warn.searchMs", "metrics.warn.brainGb", "metrics.warn.pendingSummaries",
] as const;

export interface SettingChange {
  key: string;
  current: unknown;
  fallback: unknown;
}

export interface SettingsResetView {
  changes: SettingChange[];
  /** The last reset that can still be undone; null when there is none. */
  lastReset: { at: string; backup: string; keys: string[] } | null;
}

const recordPath = (ctx: Ctx) => join(ctx.stateDir, "settings-reset.json");

/** A proxy URL may carry a password: it is not shown. */
const masked = (value: unknown) => (typeof value === "string" ? value.replace(/\/\/[^/\s]+@/, "//***@") : value);

function changedSettings(ctx: Ctx): SettingChange[] {
  const config = loadConfig(ctx.stateDir);
  return RESETTABLE_SETTINGS.filter((key) => !fixedSetting(ctx.stateDir, key)).flatMap((key) => {
    const path = key.split(".");
    const current = getPointer(config, path);
    const fallback = getPointer(DEFAULT_CONFIG, path);
    return JSON.stringify(current) === JSON.stringify(fallback) ? [] : [{ key, current: masked(current), fallback }];
  });
}

function readLastReset(ctx: Ctx): SettingsResetView["lastReset"] {
  const read = readJsonObject(recordPath(ctx));
  if (read.state !== "ok") return null;
  const { at, backup, keys } = read.value;
  if (typeof at !== "string" || typeof backup !== "string" || !Array.isArray(keys)) return null;
  const file = join(ctx.stateDir, basename(backup));
  return existsSync(file) ? { at, backup: file, keys: keys.filter((key): key is string => (RESETTABLE_SETTINGS as readonly unknown[]).includes(key)) } : null;
}

export function settingsResetView(ctx: Ctx): SettingsResetView {
  return { changes: changedSettings(ctx), lastReset: readLastReset(ctx) };
}

/** Picked keys checked > config.json copied > defaults written > the copy recorded for "Restore from backup". */
export function resetSettings(ctx: Ctx, keys: unknown): { keys: string[]; backup: string } {
  const changes = changedSettings(ctx);
  if (!Array.isArray(keys) || !keys.length || keys.some((key) => !changes.some((change) => change.key === key))) {
    throw new DockError("bad_request", "keys must name settings that differ from the defaults");
  }
  const at = ctx.now();
  const backup = `${configPath(ctx.stateDir)}.pre-reset-${stamp(at)}`;
  copyFileSync(configPath(ctx.stateDir), backup);
  const patch: Record<string, unknown> = {};
  for (const key of keys as string[]) setPointer(patch, key.split("."), structuredClone(getPointer(DEFAULT_CONFIG, key.split("."))));
  applyConfigPatch(ctx, patch);
  writeJsonAtomic(recordPath(ctx), { at: at.toISOString(), backup: basename(backup), keys });
  return { keys: keys as string[], backup };
}

/** Puts back only the keys the reset changed: anything changed elsewhere since then stays. */
export function restoreSettings(ctx: Ctx): { keys: string[] } {
  const last = readLastReset(ctx);
  if (!last) throw new DockError("not_found", "there is no reset to restore");
  const saved = readJsonObject(last.backup);
  const file = configPath(ctx.stateDir);
  const current = readJsonObject(file);
  if (saved.state !== "ok" || current.state !== "ok") throw new DockError("config_invalid", "the settings file or its backup cannot be read");
  const raw = current.value;
  const restored = last.keys.includes("language") ? [...last.keys, "languageChosen"] : last.keys;
  for (const key of restored) {
    const path = key.split(".");
    const value = getPointer(saved.value, path);
    if (value !== undefined) setPointer(raw, path, value);
    else delete (getPointer(raw, path.slice(0, -1)) as Record<string, unknown> | undefined)?.[path.at(-1)!];
  }
  writeDockConfig(ctx, raw, { indent: detectIndent(readText(file)) });
  if (last.keys.includes("language")) {
    ctx.config.language = loadConfig(ctx.stateDir).language;
    setLanguage(ctx.config.language);
  }
  rmSync(recordPath(ctx), { force: true });
  return { keys: last.keys };
}
