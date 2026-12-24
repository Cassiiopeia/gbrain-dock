// Custom setup, optional: a machine file and GBRAIN_DOCK_SET_<key> environment variables that fix or pre-fill settings.
// Order: locked file value > environment > config.json > unlocked file value > default. None of it is written to config.json.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { customSetupFileTrust } from "./custom-setup-trust.ts";
import { DEFAULT_CONFIG, loadConfig, registerConfigOverlay, type ConfigOverlay } from "./config.ts";
import { parseAssignment, validateConfigValue } from "./config-values.ts";
import { DockError } from "./contract.ts";
import { deletePointer, getPointer, readJsonObject, setPointer } from "./fsutil.ts";
import { m } from "./i18n.ts";
import { redactText } from "./redact.ts";

export type CustomSetupSource = "file" | "env";

export interface CustomSetupEntry {
  key: string;
  value: unknown;
  source: CustomSetupSource;
  isLocked: boolean;
}

/** Why a value or the whole file was left out; `key` never carries a value */
export interface CustomSetupProblem {
  reason: "broken_file" | "untrusted_file" | "unchecked_file" | "per_user_setting" | "unknown_key" | "secret_refused" | "bad_value" | "lock_without_setting";
  key: string | null;
  where: string;
}

export interface CustomSetup {
  file: string;
  isFilePresent: boolean;
  entries: CustomSetupEntry[];
  problems: CustomSetupProblem[];
}

interface CustomSetupLocation {
  file: string;
  /** false in isolated (--home) runs: the file lives in that home, not in a system folder */
  isTrustChecked: boolean;
  env: Record<string, string | undefined>;
}

// One person's folder: from a machine file or variable every user of the computer would share one brain
const PER_USER_KEYS = ["paths.gbrainHome"];

const ENV_PREFIX = "GBRAIN_DOCK_SET_";
const SECRET_NAME = /api_?key|secret|passw|credential|token/i;
// Credentials inside a URL, or a bearer value; key shapes come from the masking rules (redactText)
const URL_USERINFO_OR_BEARER = /^[a-z][a-z0-9+.-]*:\/\/[^/\s]*@|^Bearer /i;
const isSecretValue = (value: string): boolean => URL_USERINFO_OR_BEARER.test(value) || redactText(value) !== value;

const locations = new Map<string, CustomSetupLocation>();

export function customSetupPath(env: Record<string, string | undefined>, platform: string = process.platform): string {
  if (platform === "win32") return join(env.ProgramData || env.PROGRAMDATA || "C:\\ProgramData", "gbrain-dock", "custom-setup.json");
  if (platform === "darwin") return "/Library/Application Support/gbrain-dock/custom-setup.json";
  return "/etc/gbrain-dock/custom-setup.json";
}

/** Called once per context: config.json loads of this state folder get the custom setup values from here on */
export function registerCustomSetup(stateDir: string, location: CustomSetupLocation): void {
  locations.set(stateDir, location);
  registerConfigOverlay(stateDir, () => overlayOf(readCustomSetup(stateDir)));
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function leaves(value: unknown, path: string[] = [], out: [string[], unknown][] = []): [string[], unknown][] {
  if (isObject(value)) for (const [key, inner] of Object.entries(value)) leaves(inner, [...path, key], out);
  else out.push([path, value]);
  return out;
}

const isSecret = (path: string[], value: unknown): boolean =>
  (getPointer(DEFAULT_CONFIG, path) === undefined && SECRET_NAME.test(path.join("."))) || [value].flat().some((item) => typeof item === "string" && isSecretValue(item));

/** One setting of either source: checked like `config --set`, or recorded as a problem */
function addEntry(settings: CustomSetup, path: string[], value: unknown, source: CustomSetupSource, where: string): void {
  const key = path.join(".");
  if (PER_USER_KEYS.includes(key)) return void settings.problems.push({ reason: "per_user_setting", key, where });
  if (isSecret(path, value)) return void settings.problems.push({ reason: "secret_refused", key, where });
  try {
    settings.entries.push({ key, value: validateConfigValue(path, value), source, isLocked: false });
  } catch (e) {
    // The message may quote the value: only the reason and the key are kept
    const reason = e instanceof DockError && e.code !== "bad_config_value" ? "unknown_key" : "bad_value";
    settings.problems.push({ reason, key, where });
  }
}

function readFileSettings(settings: CustomSetup, location: CustomSetupLocation): void {
  const { file } = location;
  if (!settings.isFilePresent) return;
  const trust = location.isTrustChecked ? customSetupFileTrust(file, location.env) : "protected";
  if (trust !== "protected") return void settings.problems.push({ reason: trust === "open" ? "untrusted_file" : "unchecked_file", key: null, where: file });
  const read = readJsonObject(file);
  const raw = read.state === "ok" ? read.value : null;
  if (!raw || raw.version !== 1 || (raw.settings !== undefined && !isObject(raw.settings))) return void settings.problems.push({ reason: "broken_file", key: null, where: file });
  for (const key of Object.keys(raw)) if (!["version", "settings", "locked"].includes(key)) settings.problems.push({ reason: "unknown_key", key, where: file });
  for (const [path, value] of leaves(raw.settings ?? {})) if (path.length) addEntry(settings, path, value, "file", file);
  const locked = Array.isArray(raw.locked) ? raw.locked.filter((key): key is string => typeof key === "string") : [];
  for (const lock of locked) {
    const matches = settings.entries.filter((entry) => isSameOrUnder(entry.key, lock));
    for (const entry of matches) entry.isLocked = true;
    if (!matches.length) settings.problems.push({ reason: "lock_without_setting", key: lock, where: file });
  }
}

// Windows variable names have no case: each segment is matched against the real key
function envKeyPath(segments: string[]): string[] {
  let node: unknown = DEFAULT_CONFIG;
  return segments.map((segment) => {
    const key = isObject(node) ? Object.keys(node).find((name) => name.toLowerCase() === segment.toLowerCase()) : undefined;
    node = key && isObject(node) ? node[key] : undefined;
    return key ?? segment;
  });
}

function readEnvSettings(settings: CustomSetup, env: Record<string, string | undefined>): void {
  for (const [name, raw] of Object.entries(env)) {
    if (raw === undefined || !name.toUpperCase().startsWith(ENV_PREFIX)) continue;
    const path = envKeyPath(name.slice(ENV_PREFIX.length).split("__"));
    if (!path.every(Boolean)) {
      settings.problems.push({ reason: "unknown_key", key: path.join("."), where: name });
      continue;
    }
    addEntry(settings, path, parseAssignment(`${path.join(".")}=${raw}`).value, "env", name);
  }
}

export function readCustomSetup(stateDir: string): CustomSetup {
  const location = locations.get(stateDir);
  if (!location) return { file: "", isFilePresent: false, entries: [], problems: [] };
  const settings: CustomSetup = { file: location.file, isFilePresent: existsSync(location.file), entries: [], problems: [] };
  readFileSettings(settings, location);
  readEnvSettings(settings, location.env);
  return settings;
}

// Applied in this order, so a lock wins over the environment
function overlayOf({ entries }: CustomSetup): ConfigOverlay {
  const layer = (list: CustomSetupEntry[]) => {
    const out: Record<string, unknown> = {};
    for (const entry of list) {
      setPointer(out, entry.key.split("."), structuredClone(entry.value));
      if (entry.key === "language") out.languageChosen = entry.value !== "system";
    }
    return out;
  };
  return {
    defaults: layer(entries.filter((entry) => entry.source === "file" && !entry.isLocked)),
    forced: [layer(entries.filter((entry) => entry.source === "env")), layer(entries.filter((entry) => entry.isLocked))],
  };
}

const isSameOrUnder = (key: string, parent: string): boolean => key === parent || key.startsWith(`${parent}.`);

/** Values the person cannot change on this PC: locked ones and environment ones; a lock wins */
export function fixedSettings(stateDir: string): CustomSetupEntry[] {
  const { entries } = readCustomSetup(stateDir);
  const locked = entries.filter((entry) => entry.isLocked);
  return [...locked, ...entries.filter((entry) => entry.source === "env" && !locked.some((lock) => lock.key === entry.key))];
}

/** The fixed value a change of `key` would touch (the key itself, a part of it, or the section holding it) */
export function fixedSetting(stateDir: string, key: string): CustomSetupEntry | null {
  return fixedSettings(stateDir).find((entry) => isSameOrUnder(entry.key, key) || isSameOrUnder(key, entry.key)) ?? null;
}

/** Refuses a change of a fixed setting; writing the value it already has passes */
export function assertSettable(stateDir: string, path: string[], value: unknown): void {
  const key = path.join(".");
  const fixed = fixedSetting(stateDir, key);
  if (!fixed || JSON.stringify(getPointer(loadConfig(stateDir), path)) === JSON.stringify(value)) return;
  throw new DockError("setting_locked", m(fixed.isLocked ? "custom-setup.locked" : "custom-setup.env", { key }));
}

/** A new config.json built from the defaults must leave these out, or it would hide the custom setup values */
export function removeCustomSetupKeys(stateDir: string, config: Record<string, unknown>): void {
  for (const { key } of readCustomSetup(stateDir).entries) deletePointer(config, key.split("."));
}
