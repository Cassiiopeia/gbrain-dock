// The folder a new install indexes without being asked: <home>\gbrain, created and registered once.
// A record in the state folder remembers that the decision was made, so a folder the user removed is not added back.

import { existsSync, mkdirSync, readdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "./context.ts";
import { DEFAULT_DOC_EXTENSIONS, pathKey, type DocsFolder } from "./docs-folders.ts";
import { saveConfigValues } from "./download.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";

export function defaultDocsFolderPath(ctx: Pick<Ctx, "home">): string {
  // Directly under the user folder: short, easy to find, and an isolated --home resolves the same way.
  return join(ctx.home, "gbrain");
}

/** The default of 0.5.2 to 0.8.x; moveLegacyDefaultDocsFolder moves an empty one to defaultDocsFolderPath. */
export function legacyDefaultDocsFolderPath(ctx: Pick<Ctx, "home">): string {
  return join(ctx.home, "Documents", "gbrain");
}

function recordPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "docs-default.json");
}

export function isDefaultDocsDecided(ctx: Pick<Ctx, "stateDir">): boolean {
  return existsSync(recordPath(ctx));
}

export function isDefaultDocsFolder(ctx: Pick<Ctx, "home">, path: string): boolean {
  return pathKey(path) === pathKey(defaultDocsFolderPath(ctx));
}

/** The entry to add on this setup, or null: already decided once, or the user already has folders of their own. */
export function plannedDefaultDocsFolder(ctx: Pick<Ctx, "home" | "stateDir" | "config">, folders: DocsFolder[]): DocsFolder | null {
  if (isDefaultDocsDecided(ctx) || folders.length) return null;
  return { path: defaultDocsFolderPath(ctx), source: ctx.config.ingest.source, extensions: [...DEFAULT_DOC_EXTENSIONS] };
}

/** Create the folder when it is the one being added; either way remember that the default was decided. */
export function settleDefaultDocsFolder(ctx: Pick<Ctx, "stateDir" | "now">, added: DocsFolder | null): void {
  if (added) mkdirSync(added.path, { recursive: true });
  writeJsonAtomic(recordPath(ctx), { version: 1, decidedAt: ctx.now().toISOString(), added: added?.path ?? null });
}

function holdsFiles(dir: string): boolean {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true }).some((entry) => entry.isFile());
  } catch {
    // Missing or unreadable folder: nothing of the user's to keep.
    return false;
  }
}

export type LegacyDefaultMove = "none" | "moved" | "kept";

/**
 * An install that registered <home>\Documents\gbrain as its default gets <home>\gbrain instead, but only while the old
 * folder holds no files: a folder with the user's documents stays registered as it is (nothing is moved) and the new
 * default is not added next to it. An empty old folder is removed once the entry points at the new one.
 */
export function moveLegacyDefaultDocsFolder(ctx: Pick<Ctx, "home" | "stateDir" | "config" | "now">): LegacyDefaultMove {
  const legacy = legacyDefaultDocsFolderPath(ctx);
  const record = readJsonObject(recordPath(ctx));
  const added = record.state === "ok" && typeof record.value.added === "string" ? record.value.added : null;
  const folders = ctx.config.docsFolders;
  const index = folders.findIndex((entry) => pathKey(entry.path) === pathKey(legacy));
  if (index < 0 || !added || pathKey(added) !== pathKey(legacy)) return "none";
  if (holdsFiles(legacy)) return "kept";
  const target = defaultDocsFolderPath(ctx);
  mkdirSync(target, { recursive: true });
  const isTargetListed = folders.some((entry) => pathKey(entry.path) === pathKey(target));
  const next = isTargetListed ? folders.filter((_, at) => at !== index) : folders.map((entry, at) => (at === index ? { ...entry, path: target } : entry));
  saveConfigValues(ctx as Ctx, [[["docsFolders"], next]]);
  writeJsonAtomic(recordPath(ctx), { version: 1, decidedAt: ctx.now().toISOString(), added: target, movedFrom: legacy });
  try {
    if (existsSync(legacy) && !readdirSync(legacy, { recursive: true }).length) rmdirSync(legacy);
  } catch {
    // The empty old folder is only tidied up; one that cannot be removed does no harm.
  }
  return "moved";
}
