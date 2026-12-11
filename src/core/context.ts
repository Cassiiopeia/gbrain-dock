import { setLanguage } from "./i18n.ts";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadConfig, type AppConfig } from "./config.ts";
import { mcpUrlFor } from "./endpoints.ts";
import { networkEnv, applyNetworkSettings } from "./network.ts";
import { PRODUCT_NAME, STATE_DIR_NAME } from "./product.ts";

/** Where a command runs. With --home every path moves under that folder, so test runs never touch the real profile. */
export interface Ctx {
  /** User home used for every harness scan (real home, or the --home folder). */
  home: string;
  /** True when --home was given. Environment overrides such as CLAUDE_CONFIG_DIR are ignored then. */
  isolated: boolean;
  /** ~/.gbrain-dock (STATE_DIR_NAME): config.json, receipts/, backups/, secrets/, logs/, run/ */
  stateDir: string;
  /** GBRAIN_HOME for gbrain child processes (gbrain appends .gbrain itself). */
  gbrainHome: string;
  /** Windows: %LOCALAPPDATA%\<product> (gbrain-dock.exe, bun, downloads). macOS: ~/Library/Application Support/<product> (bun, downloads;
   *  the app itself lives in /Applications). Linux: ~/.local/share/<product>. */
  installDir: string;
  /** --apply given: commands may write. */
  apply: boolean;
  /** Environment to read (process.env, or a reduced copy when isolated). */
  env: Record<string, string | undefined>;
  config: AppConfig;
  /** Clock, replaceable in tests. */
  now: () => Date;
}

export interface CtxOptions {
  home?: string;
  apply?: boolean;
  port?: number;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

/** Environment variables that point at harness or gbrain folders: dropped in isolated runs. */
const LOCATION_ENV = ["CLAUDE_CONFIG_DIR", "PI_CODING_AGENT_DIR", "CODEX_HOME", "GBRAIN_HOME", "CURSOR_CONFIG_DIR", "BUN_INSTALL"];

export function makeCtx(opts: CtxOptions = {}): Ctx {
  const isolated = !!opts.home;
  const home = isolated ? resolve(opts.home!) : homedir();
  const baseEnv = { ...(opts.env ?? process.env) };
  if (isolated) {
    for (const key of LOCATION_ENV) delete baseEnv[key];
    baseEnv.USERPROFILE = home;
    baseEnv.HOME = home;
    baseEnv.LOCALAPPDATA = join(home, "AppData", "Local");
    baseEnv.APPDATA = join(home, "AppData", "Roaming");
  }
  const stateDir = join(home, STATE_DIR_NAME);
  const config = loadConfig(stateDir);
  if (opts.port) config.port = opts.port;
  // A real run (not a test with its own env) applies the proxy and certificate settings to this process.
  if (!isolated && !opts.env) applyNetworkSettings(config);
  setLanguage(config.language);
  return {
    home,
    isolated,
    stateDir,
    gbrainHome: isolated ? home : baseEnv.GBRAIN_HOME || home,
    installDir: installDirFor(home, baseEnv),
    apply: !!opts.apply,
    env: baseEnv,
    config,
    now: opts.now ?? (() => new Date()),
  };
}

/** Per-platform folder for the installed binary (Windows), the bun runtime and downloads. */
export function installDirFor(home: string, env: Record<string, string | undefined>, platform: string = process.platform): string {
  if (platform === "win32") return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), PRODUCT_NAME);
  if (platform === "darwin") return join(home, "Library", "Application Support", PRODUCT_NAME);
  return join(env.XDG_DATA_HOME || join(home, ".local", "share"), PRODUCT_NAME);
}

/** Environment for a gbrain child process: GBRAIN_HOME pinned, isolated home applied. */
/**
 * Variables npm and npx put into the environment of what they start. They describe that one npx run, not the user's
 * setup: `npm_config_registry` there is the registry the installer package came from, and bun reads it for its own installs.
 */
const INHERITED_NPM_ENV = /^npm_(?:config|package|lifecycle)_|^npm_(?:command|execpath|node_execpath)$/i;

/** The npm/npx variables in an environment (name -> value): what gbrainEnv leaves out of child processes. */
export function inheritedNpmEnv(env: Record<string, string | undefined>): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined && INHERITED_NPM_ENV.test(name)) found[name] = value;
  return found;
}

export function gbrainEnv(ctx: Ctx, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(ctx.env)) if (value !== undefined && !INHERITED_NPM_ENV.test(name)) env[name] = value;
  env.GBRAIN_HOME = ctx.gbrainHome;
  Object.assign(env, networkEnv(ctx.config));
  // gbrain embeds through the Ollama gbrain-dock manages; its address may have moved off the default port.
  env.OLLAMA_BASE_URL = `${ctx.config.ollama.url.replace(/\/+$/, "")}/v1`;
  return { ...env, ...extra };
}

export function mcpUrl(ctx: Ctx): string {
  return mcpUrlFor(ctx.config.port);
}
