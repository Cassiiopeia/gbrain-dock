// Codex profile folders (~/.codex, ~/.codex-*, CODEX_HOME) and the files inside one.

import { existsSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { readText } from "../core/fsutil.ts";
import { isDir, isSamePath } from "./shared.ts";
import type { HarnessCtx, Target } from "./types.ts";

export interface CodexPaths {
  root: string;
  config: string;
  hooks: string;
  /** AGENTS.override.md when it is non-empty (Codex reads it instead of AGENTS.md), else AGENTS.md. */
  instructions: string;
}

/** Files that mark a ~/.codex-* folder as a Codex profile (not just any folder with that prefix). */
const PROFILE_MARKERS = ["config.toml", "auth.json", "AGENTS.md", "sessions"];

/** Codex profile folders: ~/.codex, every ~/.codex-* profile, and CODEX_HOME (when not isolated) if it is another folder. */
export function codexProfiles(ctx: HarnessCtx): { root: string; fromEnv: boolean }[] {
  const defaultRoot = join(ctx.home, ".codex");
  const out: { root: string; fromEnv: boolean }[] = [];
  const add = (root: string, fromEnv: boolean) => {
    const known = out.find((entry) => isSamePath(entry.root, root));
    if (known) known.fromEnv ||= fromEnv;
    else out.push({ root, fromEnv });
  };
  if (isDir(defaultRoot)) add(defaultRoot, false);
  let names: string[] = [];
  try {
    names = readdirSync(ctx.home).filter((name) => /^\.codex-/i.test(name)).sort();
  } catch {
    // home not listable: only the default profile and CODEX_HOME are considered
    names = [];
  }
  for (const name of names) {
    const dir = join(ctx.home, name);
    if (isDir(dir) && PROFILE_MARKERS.some((marker) => existsSync(join(dir, marker)))) add(dir, false);
  }
  const envDir = ctx.isolated ? undefined : ctx.env.CODEX_HOME?.trim();
  if (envDir && isDir(envDir)) add(resolve(envDir), true);
  return out;
}

export function codexPaths(root: string): CodexPaths {
  const override = join(root, "AGENTS.override.md");
  const overrideText = readText(override);
  return {
    root,
    config: join(root, "config.toml"),
    hooks: join(root, "hooks.json"),
    instructions: overrideText !== null && overrideText.trim() ? override : join(root, "AGENTS.md"),
  };
}

export function codexTargets(ctx: HarnessCtx): Target[] {
  const defaultRoot = join(ctx.home, ".codex");
  return codexProfiles(ctx).map(({ root, fromEnv }) => {
    const id = isSamePath(root, defaultRoot) ? "default" : fromEnv && !/^\.codex-/i.test(basename(root)) ? "CODEX_HOME" : basename(root);
    const label = id === "default" ? (fromEnv ? "Codex (CODEX_HOME)" : "Codex") : `Codex ${id}`;
    return { harness: "codex" as const, id, label, root, meta: { fromEnv } };
  });
}
