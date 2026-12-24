// Claude Code profile folders (~/.claude, ~/.claude-*, CLAUDE_CONFIG_DIR) and the environment that aims gbrain setup at one.

import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDir, isSamePath } from "./shared.ts";
import type { HarnessCtx, Target } from "./types.ts";

export const CONFIG_DIR_ENV = "CLAUDE_CONFIG_DIR";
const PROFILE_MARKERS = ["settings.json", ".claude.json", "projects"];

export interface ClaudeProfile {
  /** Profile folder (settings.json, CLAUDE.md, skills/, projects/). */
  configDir: string;
  /** User config holding user-scope MCP servers. */
  userConfig: string;
  settings: string;
  claudeMd: string;
  /** CLAUDE_CONFIG_DIR value that selects this profile; null for the default profile (variable unset). */
  envValue: string | null;
}

export function profileFor(home: string, folder: string): ClaudeProfile {
  const configDir = resolve(folder);
  const isDefault = isSamePath(configDir, join(home, ".claude"));
  return {
    configDir,
    // Claude Code keeps the default profile's user config next to the folder, not inside it.
    userConfig: isDefault ? join(home, ".claude.json") : join(configDir, ".claude.json"),
    settings: join(configDir, "settings.json"),
    claudeMd: join(configDir, "CLAUDE.md"),
    envValue: isDefault ? null : configDir,
  };
}

export function profileOf(target: Target): ClaudeProfile {
  const profile = target.meta as unknown as ClaudeProfile | undefined;
  if (!profile?.userConfig) throw new Error(`target ${target.id} has no Claude Code profile data`);
  return profile;
}

/** Default profile (when ~/.claude or ~/.claude.json exists), every ~/.claude-* profile folder, and CLAUDE_CONFIG_DIR when not isolated. */
export function discoverProfiles(ctx: HarnessCtx): ClaudeProfile[] {
  const home = ctx.home;
  const folders: string[] = [];
  const defaultDir = join(home, ".claude");
  if (isDir(defaultDir) || existsSync(join(home, ".claude.json"))) folders.push(defaultDir);
  let names: string[] = [];
  try {
    names = readdirSync(home).filter((name) => name.toLowerCase().startsWith(".claude-")).sort();
  } catch {
    // home not listable: only the default profile and CLAUDE_CONFIG_DIR are considered
    names = [];
  }
  for (const name of names) {
    const dir = join(home, name);
    if (isDir(dir) && PROFILE_MARKERS.some((marker) => existsSync(join(dir, marker)))) folders.push(dir);
  }
  const envDir = ctx.isolated ? undefined : ctx.env[CONFIG_DIR_ENV]?.trim();
  if (envDir && isDir(envDir)) folders.push(envDir);
  const profiles: ClaudeProfile[] = [];
  for (const folder of folders) if (!profiles.some((profile) => isSamePath(profile.configDir, folder))) profiles.push(profileFor(home, folder));
  return profiles;
}

/**
 * Environment that aims gbrain setup at this profile. gbrain reads CLAUDE_CONFIG_DIR (empty counts as unset), else
 * $HOME/.claude, so the default profile gets an empty value plus HOME pinned, overriding an inherited CLAUDE_CONFIG_DIR.
 */
export function officialEnv(ctx: HarnessCtx, profile: ClaudeProfile): Record<string, string> {
  const target: Record<string, string> = profile.envValue === null ? { [CONFIG_DIR_ENV]: "", HOME: ctx.home } : { [CONFIG_DIR_ENV]: profile.envValue };
  return { ...target, ...gitShellPath(ctx.env) };
}

interface ShellLookup {
  platform?: string;
  which?: (name: string, path: string) => string | null;
  exists?: (path: string) => boolean;
}

/**
 * gbrain setup claude-code test-runs the hook through `sh`. Git for Windows puts only <Git>\cmd on PATH, so a normal
 * Windows user has no sh there: add Git's bin folder (next to cmd\git.exe) to PATH for that child. {} when sh is found
 * or Git is not installed.
 */
export function gitShellPath(env: Record<string, string | undefined>, lookup: ShellLookup = {}): Record<string, string> {
  if ((lookup.platform ?? process.platform) !== "win32") return {};
  const which = lookup.which ?? ((name: string, path: string) => Bun.which(name, { PATH: path }));
  const exists = lookup.exists ?? existsSync;
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "Path";
  const path = env[key] ?? "";
  if (which("sh", path)) return {};
  const git = which("git", path);
  const roots = [git ? dirname(dirname(git)) : null, env.ProgramFiles ? join(env.ProgramFiles, "Git") : null];
  for (const root of roots) {
    if (!root) continue;
    for (const bin of [join(root, "bin"), join(root, "usr", "bin")]) if (exists(join(bin, "sh.exe"))) return { [key]: `${bin};${path}` };
  }
  return {};
}

/** gbrain launcher in the POSIX form gbrain setup accepts on Windows (/c/Users/...); null when not installed. */
export function gbrainLauncher(ctx: HarnessCtx): string | null {
  // An isolated run keeps to its own home: the account's BUN_INSTALL is not part of it
  const dirs = [ctx.env.BUN_INSTALL && !ctx.isolated ? join(ctx.env.BUN_INSTALL, "bin") : null, join(ctx.home, ".bun", "bin")];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const name of ["gbrain.exe", "gbrain"]) {
      const launcher = join(dir, name);
      if (existsSync(launcher)) return toPosixPath(launcher);
    }
  }
  return null;
}

export function toPosixPath(path: string): string {
  const slashed = path.replace(/\\/g, "/");
  const drive = slashed.match(/^([A-Za-z]):\/(.*)$/);
  return drive ? `/${drive[1].toLowerCase()}/${drive[2]}` : slashed;
}
