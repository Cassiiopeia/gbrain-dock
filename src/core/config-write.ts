// The one way config.json is written: every changed setting is logged with its old and new value and who changed it.
// Only the listed keys show values; any other key shows its name alone, an address shows its host alone.

import { recordCaptureSwitch } from "./capture-off-periods.ts";
import { currentActor, writeLogLine } from "./action-log.ts";
import { configPath, DEFAULT_CONFIG } from "./config.ts";
import type { Ctx } from "./context.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";

const VALUE_KEYS = new Set([
  "version", "port", "uiPort", "bind", "language", "languageChosen", "motion",
  "ai.provider", "ai.model", "ai.chatModel", "ai.expansionModel", "ai.embeddingModel", "ai.embeddingDimensions", "ai.isEmbeddingEnabled",
  "ollama.embeddingModel", "ollama.manage", "ollama.remote", "ollama.cpuOnly",
  "gbrain.autoUpdate", "gbrain.channel", "gbrain.checkIntervalHours",
  "network.verifyTls", "ingest.workers", "ingest.allowNoncanonicalRoot",
  "summarize.timeoutSeconds", "summarize.maxTranscriptChars", "summarize.retentionDays", "summarize.effort", "summarize.onStart", "summarize.everyMinutes", "summarize.parallel",
  "update.check", "update.auto", "update.checkIntervalHours", "update.verifyTls",
  "agentGuide.settings", "logs.retentionDays",
]);
// Sections that hold only switches, numbers and days
const VALUE_SECTIONS = ["capture.", "recall.", "schedule.", "metrics."];
const ADDRESS_KEYS = new Set(["ai.baseUrl", "ollama.url", "network.proxy", "management.url", "update.source", "gbrain.installSource"]);

function leaves(value: unknown, prefix = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, item] of Object.entries(value)) leaves(item, prefix ? `${prefix}.${key}` : key, out);
  } else if (prefix) out.set(prefix, value);
  return out;
}

/** Scheme, host and port: a user name, password, path or query (PostgreSQL connection strings too) is dropped. */
function hostOnly(value: unknown): string {
  if (value === null || value === undefined || value === "") return "none";
  try {
    const url = new URL(String(value));
    return url.host ? `${url.protocol}//${url.host}` : "changed";
  } catch {
    // not an address: the value stays out of the log
    return "changed";
  }
}

function describe(key: string, before: unknown, after: unknown): string {
  const isShown = VALUE_KEYS.has(key) || VALUE_SECTIONS.some((section) => key.startsWith(section));
  if (ADDRESS_KEYS.has(key)) return `key=${key} old=${hostOnly(before)} new=${hostOnly(after)}`;
  return isShown ? `key=${key} old=${JSON.stringify(before ?? null)} new=${JSON.stringify(after ?? null)}` : `key=${key} changed`;
}

/** A missing key counts as its default, so a new file lists only what differs from the defaults. */
export function settingChanges(before: unknown, after: unknown): string[] {
  const [defaults, old, next] = [leaves(DEFAULT_CONFIG), leaves(before), leaves(after)];
  const effective = (side: Map<string, unknown>, key: string) => (side.has(key) ? side.get(key) : defaults.get(key));
  return [...new Set([...old.keys(), ...next.keys()])]
    .filter((key) => JSON.stringify(effective(old, key)) !== JSON.stringify(effective(next, key)))
    .map((key) => describe(key, effective(old, key), effective(next, key)));
}

export function writeDockConfig(ctx: Pick<Ctx, "stateDir" | "home">, value: unknown, options: Parameters<typeof writeJsonAtomic>[2] = {}): void {
  const file = configPath(ctx.stateDir);
  const read = readJsonObject(file);
  writeJsonAtomic(file, value, options);
  // The exact moment the person switched saving off or on
  recordCaptureSwitch(ctx.stateDir, (value as { capture?: { sessions?: boolean } }).capture?.sessions !== false);
  try {
    for (const change of settingChanges(read.state === "ok" ? read.value : {}, value)) {
      writeLogLine(ctx, "info", "settings", `by=${currentActor()} home=${JSON.stringify(ctx.home)} ${change}`);
    }
  } catch {
    // the settings are written; only the record of the change is lost
  }
}
