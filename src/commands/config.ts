// gbrain-dock config                         show config.json merged over the defaults (no secrets live there)
// gbrain-dock config --set key.path=value    plan one change; with --apply write it

import { isKnownFeature } from "../core/trial-features.ts";
import { LOG_SOURCE_IDS } from "../logs/sources.ts";
import { isAbsolutePath, isInstallSource } from "../core/gbrain-source.ts";
import { isLanguage, LANGUAGES, setLanguage } from "../core/i18n.ts";
import { isProvider, PROVIDERS } from "../core/llm.ts";
import { DEFAULT_CONFIG, RECALL_MODES, configPath, loadConfig, type AppConfig } from "../core/config.ts";
import { DISCOVER_EXTENSIONS } from "../core/discover-defaults.ts";
import { docsPathProblem, migrateDocsConfig, normalizeDocsFolder } from "../core/docs-folders.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { detectIndent, getPointer, readJsonObject, readText, setPointer, writeJsonAtomic } from "../core/fsutil.ts";
import type { ParsedArgs } from "../cli.ts";

/** Keys whose change only reaches the gbrain server after a restart. */
const RESTART_KEYS = ["port", "bind", "ai", "paths", "gbrain", "ollama"];

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function typeName(v: unknown): string {
  return v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
}

/** Check one value against the default at the same path; returns the value to store. */
export function validateConfigValue(path: string[], value: unknown): unknown {
  if (path[0] === "features") return validateFeatureValue(path, value);
  const key = path.join(".");
  if (path.length === 0 || key === "version") throw new DockError("bad_config_key", `${key || "(empty)"} cannot be set`);
  if (path[0] === "management") throw new DockError("bad_config_key", "management is changed with: gbrain-dock admin connect (the key is checked first)");
  const def = getPointer(DEFAULT_CONFIG, path);
  const parent = getPointer(DEFAULT_CONFIG, path.slice(0, -1));
  if (def === undefined && !(parent && typeof parent === "object" && !Array.isArray(parent) && path[path.length - 1] in (parent as object))) {
    throw new DockError("unknown_config_key", `unknown config key: ${key}`, "gbrain-dock config  (lists every key)");
  }
  if (def === null) {
    if (key === "ai.provider" && value !== null && value !== "" && !isProvider(value)) throw new DockError("bad_config_value", `ai.provider is one of ${Object.keys(PROVIDERS).join(", ")}`);
    if ((key === "network.proxy" || key === "network.npmRegistry") && typeof value === "string" && value !== "" && !/^https?:\/\//i.test(value)) throw new DockError("bad_config_value", `${key} takes an http(s) URL`);
    if (typeof value === "string" && value !== "") {
      if (key === "gbrain.installSource" && !isInstallSource(value)) throw new DockError("bad_config_value", "gbrain.installSource takes an http(s) URL or an absolute path of a gbrain source archive (.tar.gz or .tgz)");
      if (key !== "paths.caFile" && path[0] === "paths" && !isAbsolutePath(value)) throw new DockError("bad_config_value", `${key} takes an absolute path`);
    }
    if (value === null || typeof value === "string") return value === "" ? null : value;
    throw new DockError("bad_config_value", `${key} takes a string or null`);
  }
  if (key === "docsFolders") return validateDocsFolders(value);
  if (key === "teamBrains") throw new DockError("bad_config_key", "teamBrains is changed with: gbrain-dock team");
  if (Array.isArray(def)) {
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw new DockError("bad_config_value", `${key} takes a list of strings`);
    if (key === "discover.extensions" && (!value.length || value.some((v) => !(DISCOVER_EXTENSIONS as readonly string[]).includes(v.toLowerCase())))) throw new DockError("bad_config_value", `discover.extensions takes ${DISCOVER_EXTENSIONS.join(", ")}`);
    if (key === "discover.extraRoots" && value.some((v) => v.includes("*") || docsPathProblem(v) !== null)) throw new DockError("bad_config_value", "discover.extraRoots takes absolute folder paths");
    if (key === "schedule.times" && value.some((v) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))) throw new DockError("bad_config_value", "schedule.times takes HH:MM times, e.g. 12:00;17:20");
    if (key === "logs.exportSources" && (!value.length || value.some((v) => !(LOG_SOURCE_IDS as readonly string[]).includes(v)))) throw new DockError("bad_config_value", `logs.exportSources takes ${LOG_SOURCE_IDS.join(", ")}`);
    if (key === "schedule.days" && value.some((v) => !WEEKDAYS.includes(v))) throw new DockError("bad_config_value", `schedule.days takes ${WEEKDAYS.join(", ")}`);
    return value;
  }
  if (typeof def === "object") {
    if (typeName(value) !== "object") throw new DockError("bad_config_value", `${key} takes an object`);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = validateConfigValue([...path, k], v);
    return out;
  }
  if (typeof def === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new DockError("bad_config_value", `${key} takes a number`);
    if ((key === "port" || key === "uiPort") && (!Number.isInteger(value) || value < 1 || value > 65535)) throw new DockError("bad_config_value", `${key} must be a TCP port`);
    const intRange = (name: string, min: number, max: number) => {
      if (key === name && (!Number.isInteger(value) || value < min || value > max)) throw new DockError("bad_config_value", `${name} is an integer from ${min} to ${max}`);
    };
    intRange("update.checkIntervalHours", 1, 168);
    intRange("gbrain.checkIntervalHours", 1, 168);
    intRange("discover.aiTimeoutSeconds", 10, 900);
    intRange("discover.aiBatchSize", 1, 30);
    intRange("discover.aiParallel", 1, 4);
    intRange("discover.maxDepth", 1, 8);
    intRange("summarize.parallel", 1, 6);
    intRange("logs.retentionDays", 0, 3650);
    intRange("metrics.intervalMinutes", 0, 1440);
    intRange("metrics.keepDays", 1, 365);
    const intMin = (name: string, min: number) => {
      if (key === name && (!Number.isInteger(value) || value < min)) throw new DockError("bad_config_value", `${name} must be an integer of at least ${min}`);
    };
    const numMin = (name: string, min: number) => {
      if (key === name && value < min) throw new DockError("bad_config_value", `${name} must be at least ${min}`);
    };
    intMin("ingest.workers", 1);
    numMin("ingest.importTimeoutMinutes", 1);
    numMin("ingest.embedTimeoutMinutes", 1);
    numMin("ingest.stallMinutes", 1);
    numMin("summarize.timeoutSeconds", 1);
    numMin("summarize.maxTranscriptChars", 1);
    intMin("summarize.retentionDays", 0);
    numMin("recall.limit", 1);
    numMin("recall.timeoutMs", 1);
    numMin("recall.pauseSeconds", 0);
    numMin("recall.snippetChars", 1);
    numMin("recall.minPromptChars", 0);
    numMin("ai.embeddingDimensions", 1);
    if (key.startsWith("metrics.warn.") && value < 0) throw new DockError("bad_config_value", `${key} is 0 (off) or a positive number`);
    if (key === "summarize.everyMinutes" && (!Number.isInteger(value) || value < 0)) throw new DockError("bad_config_value", "summarize.everyMinutes is 0 (off) or a positive integer; values under 10 run every 10 minutes");
    return value;
  }
  if (typeof def === "boolean") {
    if (typeof value !== "boolean") throw new DockError("bad_config_value", `${key} takes true or false`);
    return value;
  }
  if (typeof value !== "string") throw new DockError("bad_config_value", `${key} takes a string`);
  if (key === "ollama.url" && !/^https?:\/\/[^/]/i.test(value)) throw new DockError("bad_config_value", "ollama.url takes an http(s) URL, e.g. http://ollama.lan:11434");
  if (key === "recall.mode" && !(RECALL_MODES as readonly string[]).includes(value)) throw new DockError("bad_config_value", `recall.mode is one of ${RECALL_MODES.join(", ")}`);
  if (key === "language" && value !== "system" && !isLanguage(value)) throw new DockError("bad_config_value", `language is one of ${LANGUAGES.map((entry) => entry.id).join(", ")}`);
  if (key === "gbrain.channel" && !/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,99}$/.test(value)) throw new DockError("bad_config_value", "gbrain.channel is stable or a tag or commit of garrytan/gbrain");
  return value;
}

/** features.choices.<id> and features.seen take only ids of the trial feature list. */
function validateFeatureValue(path: string[], value: unknown): unknown {
  const isGroup = path.length === 1 || (path.length === 2 && path[1] === "choices");
  if (isGroup && value && typeof value === "object" && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, validateFeatureValue([...path, key], entry)]));
  }
  if (path[1] === "choices" && path.length === 3 && isKnownFeature(path[2]) && typeof value === "boolean") return value;
  if (path[1] === "seen" && path.length === 2 && Array.isArray(value) && value.every((id) => typeof id === "string" && isKnownFeature(id))) return value;
  throw new DockError("bad_config_value", `${path.join(".")}: unknown feature or wrong value`);
}

/** docsFolders: a list of paths or { path, source?, extensions?, exclude? }; paths get the default source and extensions. */
function validateDocsFolders(value: unknown): unknown {
  if (!Array.isArray(value)) throw new DockError("bad_config_value", "docsFolders takes a list of folders");
  return value.map((item) => {
    const source = item && typeof item === "object" ? (item as { source?: unknown }).source : undefined;
    if (source !== undefined && (typeof source !== "string" || !/^[A-Za-z0-9_-]+$/.test(source.trim()))) throw new DockError("bad_config_value", "docsFolders: source takes letters, digits, _ and -");
    const entry = normalizeDocsFolder(item, DEFAULT_CONFIG.ingest.source);
    const problem = entry ? docsPathProblem(entry.path) : "an entry needs a path";
    if (problem || !entry) throw new DockError("bad_config_value", `docsFolders: ${problem}`);
    return entry;
  });
}

/** Parse `key.path=value`: JSON when it parses (numbers, booleans, null, lists), else the raw string. */
export function parseAssignment(text: string): { path: string[]; value: unknown } {
  const eq = text.indexOf("=");
  if (eq <= 0) throw new DockError("bad_arguments", `expected key.path=value, got: ${text}`);
  const path = text.slice(0, eq).trim().split(".").filter(Boolean);
  const raw = text.slice(eq + 1);
  let parsed: unknown = raw;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON: the value is the raw string.
    parsed = raw;
  }
  const defaultValue = getPointer(DEFAULT_CONFIG, path);
  // A string key keeps a value like "123" as text.
  if (typeof defaultValue === "string" || defaultValue === null) parsed = raw === "null" && defaultValue === null ? null : typeof parsed === "string" ? parsed : raw;
  if (Array.isArray(defaultValue) && typeof parsed === "string") parsed = parsed.split(";").map((item) => item.trim()).filter(Boolean);
  return { path, value: parsed };
}

function readRaw(ctx: Ctx): Record<string, unknown> {
  const file = configPath(ctx.stateDir);
  const read = readJsonObject(file);
  if (read.state === "invalid") throw new DockError("config_invalid", `${file} is invalid: ${read.error}`, "ask your AI agent to repair this settings file; GBrain-Dock uses the defaults until then");
  if (read.state !== "ok") {
    // update.auto stays out of a new file: only a value the user set counts as explicit (isolated runs then do not auto update).
    const { update, ...rest } = structuredClone(DEFAULT_CONFIG) as unknown as Record<string, unknown> & { update: Record<string, unknown> };
    const { auto: _auto, ...updateRest } = update;
    return { ...rest, update: updateRest };
  }
  // A write always leaves the new docs folder form behind, never the older keys next to it.
  migrateDocsConfig(read.value);
  return read.value;
}

function flatten(obj: unknown, prefix: string[] = [], out: [string[], unknown][] = []): [string[], unknown][] {
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    for (const [key, value] of Object.entries(obj)) flatten(value, [...prefix, key], out);
  } else out.push([prefix, obj]);
  return out;
}

/** Validate a partial config and write it over config.json (unknown keys already in the file are kept). */
export function applyConfigPatch(ctx: Ctx, patch: unknown): { config: AppConfig; changed: string[] } {
  if (typeName(patch) !== "object") throw new DockError("bad_config_value", "the body must be a JSON object");
  const raw = readRaw(ctx);
  const changed: string[] = [];
  for (const [path, value] of flatten(patch)) {
    const validated = validateConfigValue(path, value);
    if (JSON.stringify(getPointer(raw, path)) !== JSON.stringify(validated)) changed.push(path.join("."));
    if (path.join(".") === "language") {
      if (raw.languageChosen !== (validated !== "system") && !changed.includes("language")) changed.push("language");
      raw.languageChosen = validated !== "system";
    }
    setPointer(raw, path, validated);
  }
  if (changed.length) {
    const file = configPath(ctx.stateDir);
    writeJsonAtomic(file, raw, { indent: detectIndent(readText(file)) });
  }
  const config = loadConfig(ctx.stateDir);
  // Server-side texts (health rows, notifications, errors) follow a new language at once, like the reloaded page.
  if (changed.includes("language")) {
    ctx.config.language = config.language;
    setLanguage(config.language);
  }
  return { config, changed };
}

export function isRestartRequired(changed: string[]): boolean {
  return changed.some((key) => RESTART_KEYS.includes(key.split(".")[0]));
}

export async function configCommand(ctx: Ctx, args: ParsedArgs): Promise<CommandResult> {
  const file = configPath(ctx.stateDir);
  const set = args.flags.set;
  if (args.isSetRepeated) throw new DockError("bad_arguments", "--set takes one key.path=value per command", "gbrain-dock config --set key.path=value --apply");
  if (typeof set !== "string") {
    if (set !== undefined) throw new DockError("bad_arguments", "--set needs key.path=value");
    const read = readJsonObject(file);
    return ok("config", "status", { path: file, exists: read.state !== "missing", valid: read.state !== "invalid", error: read.state === "invalid" ? read.error : undefined, config: loadConfig(ctx.stateDir) });
  }
  const { path, value } = parseAssignment(set);
  const validated = validateConfigValue(path, value);
  const current = path.join(".") === "language" ? loadConfig(ctx.stateDir).language : getPointer(readRaw(ctx), path) ?? getPointer(DEFAULT_CONFIG, path);
  const key = path.join(".");
  if (JSON.stringify(current) === JSON.stringify(validated)) return ok("config", "up_to_date", { path: file, key, value: validated });
  if (!ctx.apply) return ok("config", "plan", { path: file, key, from: current, to: validated }, { next: `gbrain-dock config --set ${set} --apply` });
  const { config, changed } = applyConfigPatch(ctx, Object.fromEntries([[path[0], path.length === 1 ? validated : nest(path.slice(1), validated)]]));
  return ok("config", "applied", { path: file, key, from: current, to: validated, config }, { apply: true, next: isRestartRequired(changed) ? "restart gbrain-dock serve (or POST /api/v1/server/restart) to apply" : null });
}

function nest(path: string[], value: unknown): unknown {
  return path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);
}
