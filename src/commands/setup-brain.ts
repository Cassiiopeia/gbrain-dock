// gbrain-side work of `gbrain-dock setup`: installing gbrain, brain init, AI settings and the MCP token.

import { shareWithBrain, startPrivateServer } from "../database/private-server.ts";
import { brainPages } from "../database/checks.ts";
import { databasePassword } from "../core/database-secret.ts";
import { saveConfigValues } from "../core/download.ts";
import { HIGHLIGHT_IDS } from "../core/highlights.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { brainConfigPath, brainValue, desiredBrainAi, inspectBrain, SCHEMA_SIZING_KEYS } from "../core/brain.ts";
import { configPath, type AppConfig } from "../core/config.ts";
import { m } from "../core/i18n.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { gbrainHomeOf, type Ctx } from "../core/context.ts";
import { readUpdateState } from "../core/gbrain-update.ts";
import { backupFile, detectIndent, readJsonObject, readText, setPointer, stamp, writeJsonAtomic } from "../core/fsutil.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import { installGbrainPackage } from "../core/runtime-install.ts";
import { setSecret } from "../core/secrets.ts";
import { hostPlatform, type Platform } from "../core/platform.ts";
import { recordCreated } from "../uninstall/manifest.ts";
import { readBrainHolder } from "../serve/brain-holder.ts";
import { readServerPid } from "../serve/runtime.ts";

/** `bun install -g <ref>` without git; picks an npm registry that answers and applies the update TLS settings. */
export async function realInstallGbrain(ctx: Ctx, bun: string, ref: string): Promise<{ ok: boolean; detail: string }> {
  const result = await installGbrainPackage({ ...ctx, config: { ...ctx.config, gbrain: { ...ctx.config.gbrain, pinnedRef: ref } } }, bun);
  return { ok: result.ok, detail: result.detail };
}

export function findOllamaExe(ctx: Ctx, platform: Platform = hostPlatform, exists: (path: string) => boolean = existsSync): string | null {
  const candidates = [ctx.config.paths.ollama, ...platform.ollamaCandidates(ctx), ctx.isolated ? null : Bun.which("ollama", { PATH: ctx.env.PATH ?? ctx.env.Path ?? "" })];
  for (const candidate of candidates) if (candidate && exists(candidate)) return candidate;
  return null;
}

/** The token line `gbrain auth create` prints. The value is returned to the caller and never logged. */
export function parseAuthToken(stdout: string): string | null {
  const lines = stdout.replace(/\r/g, "").split("\n");
  const start = lines.findIndex((line) => /Token created/i.test(line));
  for (const line of start >= 0 ? lines.slice(start + 1) : lines) {
    const candidate = line.trim();
    if (/^[A-Za-z0-9._~+\/=-]{20,}$/.test(candidate)) return candidate;
  }
  return null;
}

/** `url` puts the new brain on a PostgreSQL server instead of the built-in database. */
export function brainInitArgs(config: AppConfig, url?: string, isAttaching = false): string[] {
  return [
    "init",
    ...(url ? ["--url", url] : ["--pglite"]),
    "--non-interactive",
    "--json",
    "--skip-embed-check",
    // A brain that exists keeps its own models and vector width: naming others would be refused
    ...(isAttaching ? [] : [
      "--embedding-model",
      config.ai.embeddingModel,
      "--embedding-dimensions",
      String(config.ai.embeddingDimensions),
      // Before a provider is chosen the brain starts without chat and expansion models; setup adds them later.
      ...(config.ai.chatModel ? ["--chat-model", config.ai.chatModel, "--expansion-model", config.ai.expansionModel] : []),
    ]),
  ];
}

/** File-plane AI keys of the brain that differ from what gbrain-dock wants (schema-sizing keys reported separately). */
export function aiDiff(ctx: Ctx): { change: Record<string, string>; sizing: string[]; before: Record<string, string> } {
  const read = readJsonObject(brainConfigPath(ctx));
  const brainConfig = read.state === "ok" ? read.value : null;
  const change: Record<string, string> = {};
  const sizing: string[] = [];
  // What the brain holds now for a key about to be replaced: the plan names it, so nothing changes silently
  const before: Record<string, string> = {};
  for (const [key, want] of Object.entries(desiredBrainAi(ctx.config))) {
    const have = brainValue(brainConfig, key);
    if (String(have) === String(want)) continue;
    if (SCHEMA_SIZING_KEYS.includes(key)) {
      if (have !== undefined) sizing.push(`${key}: ${have} (want ${want})`);
    } else {
      change[key] = String(want);
      if (have !== undefined && have !== null && String(have) !== "") before[key] = String(have);
    }
  }
  return { change, sizing, before };
}

export function writeBrainAi(ctx: Ctx, change: Record<string, string>): string | null {
  const path = brainConfigPath(ctx);
  const read = readJsonObject(path);
  if (read.state !== "ok") throw new DockError("brain_config_unreadable", read.state === "missing" ? m("setup.error.brainConfigMissing", { path }) : m("setup.error.brainConfigInvalid", { path, error: read.error }));
  const backup = backupFile(path, join(ctx.stateDir, "backups", stamp(ctx.now())));
  const brainConfig = read.value;
  for (const [key, wanted] of Object.entries(change)) setPointer(brainConfig, key.split("."), wanted);
  writeJsonAtomic(path, brainConfig, { indent: detectIndent(readText(path)) });
  return backup;
}

/**
 * Attaching from a computer that did not make the brain: gbrain saves this computer's settings first and then
 * refuses at its content folder, which lives on the writing computer. It makes no folder there, and nothing else is left to do.
 */
function isOnlyWriterFolderMissing(ctx: Ctx, run: { stdout: string; stderr: string }): boolean {
  return /registered root .+ does not exist/.test(`${run.stderr}\n${run.stdout}`) && inspectBrain(ctx).initialized;
}

export async function initBrain(ctx: Ctx, gbrain: GbrainRunner, url?: string, isAttaching = false): Promise<void> {
  // An empty brain over a restorable one would hide it
  if (readUpdateState(ctx).isRestoreNeeded) throw new DockError("restore_needed", m("setup.error.restoreNeeded"), "gbrain-dock gbrain-update --rollback --apply");
  const isBrainNew = !inspectBrain(ctx).initialized;
  const run = await gbrain.run(brainInitArgs(ctx.config, url, isAttaching), { timeoutMs: 600_000 });
  if (run.exitCode !== 0 && !(isAttaching && isOnlyWriterFolderMissing(ctx, run))) {
    const lastLine = (run.stderr || run.stdout).trim().split("\n").slice(-1)[0] ?? "";
    // a shared brain: say what was left alone and what to do, ahead of gbrain's own words
    throw new Error(`${isAttaching ? `${m("setup.attachFailed")} ` : ""}gbrain init exited ${run.exitCode}: ${lastLine}`);
  }
  if (!inspectBrain(ctx).initialized) throw new Error("gbrain init finished but no brain was found");
  // The uninstall may delete this brain only when gbrain-dock made it
  // The pages of an attached brain are not Dock's: uninstall must never offer to drop them
  if (isBrainNew) recordCreated(ctx, isAttaching ? "own-brain" : "brain-folder", join(ctx.gbrainHome, ".gbrain"));
  // A new installation is not shown the cards that introduce features to existing users
  if (isBrainNew) saveConfigValues(ctx, [[["features", "answeredHighlights"], [...HIGHLIGHT_IDS]]]);
  // Started without embeddings: the brain keeps the chosen model's width, so turning them on later keeps every page
  if (ctx.config.ai.isEmbeddingEnabled) return;
  // A brain other computers use keeps its own setting: gbrain's "config set" would write it for all of them
  if (isAttaching) turnEmbeddingOffHere(ctx);
  else {
    const disabled = await gbrain.run(["config", "set", "embedding_disabled", "true"], { timeoutMs: 120_000 });
    if (disabled.exitCode !== 0) throw new Error(`gbrain config set embedding_disabled exited ${disabled.exitCode}: ${(disabled.stderr || disabled.stdout).trim().split("\n").slice(-1)[0] ?? ""}`);
  }
}

/** The brain where the first setup chose it: Dock's own server, the person's server, or the built-in database. */
export async function initChosenBrain(ctx: Ctx, gbrain: GbrainRunner): Promise<void> {
  const { newBrain, url } = ctx.config.database;
  if (newBrain === "private") {
    const own = await startPrivateServer(ctx);
    // Chosen and gone since: making the built-in brain instead would be a choice nobody made
    if (!own) throw new Error(m("setup.privateServerGone"));
    await shareWithBrain(ctx);
    return initBrain(ctx, gbrain, own);
  }
  if (newBrain === "existing" && url) {
    // The server is asked before gbrain is: off already, it needs the same words as a stop during the attach
    const pages = await brainPages(url, databasePassword(ctx) ?? "").catch((error) => {
      throw new Error(`${m("setup.attachFailed")} ${errorMessage(error)}`, { cause: error });
    });
    return initBrain(ctx, gbrain, url, pages !== null);
  }
  await initBrain(ctx, gbrain);
}

/** This computer's own file only; gbrain takes the switch from there or from the database. */
function turnEmbeddingOffHere(ctx: Ctx): void {
  const path = brainConfigPath(ctx);
  const read = readJsonObject(path);
  if (read.state !== "ok") throw new DockError("brain_config_unreadable", m("setup.error.brainConfigUnread", { path }));
  writeJsonAtomic(path, { ...read.value, embedding_disabled: true }, { indent: detectIndent(readText(path)) });
}

/** A missing or broken file must never redirect a queued write to the default brain. */
export function assertSetupTarget(ctx: Ctx): void {
  const saved = readJsonObject(configPath(ctx.stateDir));
  if (saved.state !== "ok") throw new Error(m("setup.targetChanged"));
  const paths = saved.value.paths;
  const home = (paths as { gbrainHome?: unknown } | undefined)?.gbrainHome;
  if ((home ?? null) !== (ctx.config.paths.gbrainHome ?? null) || gbrainHomeOf(ctx.config, ctx.isolated, ctx.home, ctx.env) !== ctx.gbrainHome) {
    throw new Error(m("setup.targetChanged"));
  }
}

/** Revoke an active token of the configured name, issue a new one and store it. */
export async function issueMcpToken(ctx: Ctx, gbrain: GbrainRunner): Promise<void> {
  // The person's own HTTP server keeps the built-in brain open for good: asking gbrain would only wait out the timeout
  const userServer = readBrainHolder(ctx);
  if (userServer?.isHttp && userServer.pid !== readServerPid(ctx)?.pid) throw new Error(m("setup.brainHeld", { pid: userServer.pid }));
  const name = ctx.config.gbrain.tokenName;
  const list = await gbrain.run(["auth", "list", "--json"], { timeoutMs: 120_000 });
  if (list.exitCode !== 0 || !Array.isArray(list.json)) {
    const holder = readBrainHolder(ctx);
    throw new Error(holder?.isServe ? m("setup.brainHeld", { pid: holder.pid }) : m("setup.authListFailed"));
  }
  const rows = list.json as { name?: string; status?: string }[];
  if (rows.some((row) => row.name === name && row.status === "active")) {
    assertSetupTarget(ctx);
    const revoke = await gbrain.run(["auth", "revoke", name], { timeoutMs: 120_000 });
    if (revoke.exitCode !== 0) throw new Error(`gbrain auth revoke exited ${revoke.exitCode}`);
  }
  assertSetupTarget(ctx);
  const create = await gbrain.run(["auth", "create", name], { timeoutMs: 120_000 });
  if (create.exitCode !== 0) throw new Error(`gbrain auth create exited ${create.exitCode}`);
  const token = parseAuthToken(create.stdout);
  if (!token) throw new Error("gbrain auth create printed no token");
  await setSecret(ctx, "mcp-token", token);
}
