// gbrain-dock config                         show config.json merged over the defaults (no secrets live there)
// gbrain-dock config --set key.path=value    plan one change; with --apply write it

import { assertSettable, fixedSetting, fixedSettings, readCustomSetup, removeCustomSetupKeys } from "../core/custom-setup.ts";
import { parseAssignment, validateConfigValue } from "../core/config-values.ts";
import { setLanguage } from "../core/i18n.ts";
import { DEFAULT_CONFIG, configPath, loadConfig, type AppConfig } from "../core/config.ts";
import { migrateDocsConfig } from "../core/docs-folders.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { writeDockConfig } from "../core/config-write.ts";
import { detectIndent, getPointer, readJsonObject, readText, setPointer } from "../core/fsutil.ts";
import type { ParsedArgs } from "../cli.ts";

export { parseAssignment, validateConfigValue };

/** Keys whose change only reaches the gbrain server after a restart. */
const RESTART_KEYS = ["port", "bind", "ai", "paths", "gbrain", "ollama"];

function typeName(v: unknown): string {
  return v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
}

function readRaw(ctx: Ctx): Record<string, unknown> {
  const file = configPath(ctx.stateDir);
  const read = readJsonObject(file);
  if (read.state === "invalid") throw new DockError("config_invalid", `${file} is invalid: ${read.error}`, "ask your AI agent to repair this settings file; GBrain-Dock uses the defaults until then");
  if (read.state !== "ok") {
    // update.auto stays out of a new file: only a value the user set counts as explicit (isolated runs then do not auto update).
    const { update, ...rest } = structuredClone(DEFAULT_CONFIG) as unknown as Record<string, unknown> & { update: Record<string, unknown> };
    const { auto: _auto, ...updateRest } = update;
    const fresh = { ...rest, update: updateRest };
    removeCustomSetupKeys(ctx.stateDir, fresh);
    return fresh;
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
  const entries = flatten(patch).map(([path, value]) => [path, validateConfigValue(path, value)] as const);
  // All or nothing: one locked value refuses the whole change
  for (const [path, validated] of entries) assertSettable(ctx.stateDir, path, validated);
  for (const [path, validated] of entries) {
    // A fixed value that did not change stays out of config.json
    if (fixedSetting(ctx.stateDir, path.join("."))) continue;
    if (JSON.stringify(getPointer(raw, path)) !== JSON.stringify(validated)) changed.push(path.join("."));
    if (path.join(".") === "language") {
      if (raw.languageChosen !== (validated !== "system") && !changed.includes("language")) changed.push("language");
      raw.languageChosen = validated !== "system";
    }
    setPointer(raw, path, validated);
  }
  if (changed.length) {
    const file = configPath(ctx.stateDir);
    writeDockConfig(ctx, raw, { indent: detectIndent(readText(file)) });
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

/** What the screen needs: which keys are fixed and what was left out (never a value) */
function customSetupView(ctx: Ctx) {
  const { file, problems } = readCustomSetup(ctx.stateDir);
  const fixed = fixedSettings(ctx.stateDir).map(({ key, source }) => ({ key, source }));
  return { file, fixed, problems };
}

export async function configCommand(ctx: Ctx, args: ParsedArgs): Promise<CommandResult> {
  const file = configPath(ctx.stateDir);
  const set = args.flags.set;
  if (args.isSetRepeated) throw new DockError("bad_arguments", "--set takes one key.path=value per command", "gbrain-dock config --set key.path=value --apply");
  if (typeof set !== "string") {
    if (set !== undefined) throw new DockError("bad_arguments", "--set needs key.path=value");
    const read = readJsonObject(file);
    return ok("config", "status", { path: file, exists: read.state !== "missing", valid: read.state !== "invalid", error: read.state === "invalid" ? read.error : undefined, config: loadConfig(ctx.stateDir), customSetup: customSetupView(ctx) });
  }
  const { path, value } = parseAssignment(set);
  const validated = validateConfigValue(path, value);
  assertSettable(ctx.stateDir, path, validated);
  const key = path.join(".");
  // Without an own value the one in effect counts (custom setup or default); a fixed value that passed is already it
  const effective = getPointer(loadConfig(ctx.stateDir), path);
  const current = key === "language" || fixedSetting(ctx.stateDir, key) ? effective : getPointer(readRaw(ctx), path) ?? effective;
  if (JSON.stringify(current) === JSON.stringify(validated)) return ok("config", "up_to_date", { path: file, key, value: validated });
  if (!ctx.apply) return ok("config", "plan", { path: file, key, from: current, to: validated }, { next: `gbrain-dock config --set ${set} --apply` });
  const { config, changed } = applyConfigPatch(ctx, Object.fromEntries([[path[0], path.length === 1 ? validated : nest(path.slice(1), validated)]]));
  return ok("config", "applied", { path: file, key, from: current, to: validated, config }, { apply: true, next: isRestartRequired(changed) ? "restart gbrain-dock serve (or POST /api/v1/server/restart) to apply" : null });
}

function nest(path: string[], value: unknown): unknown {
  return path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value);
}
