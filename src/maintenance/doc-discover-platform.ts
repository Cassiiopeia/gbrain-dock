// What the folder discovery needs to know about this PC: where the user's known folders really are (Documents and
// Desktop may be redirected to OneDrive and have localized names), which drives are fixed local disks, and whether a
// folder is a OneDrive placeholder that is not on the disk. The Windows calls live in doc-discover-winapi.ts and are
// replaceable, so the scan is tested with a mock PC.

import type { Ctx } from "../core/context.ts";
import * as api from "./doc-discover-winapi.ts";
import { isUncPath, joinPath, normalizePath } from "./doc-discover-paths.ts";

export interface KnownFolders {
  home: string;
  documents: string | null;
  desktop: string | null;
  downloads: string | null;
}

export interface DiscoverPlatform {
  knownFolders(): KnownFolders;
  /** Roots ("C:/") of the fixed local drives; empty without drives (and on other systems). */
  fixedDrives(): string[];
  /** true for a OneDrive placeholder folder that is not on this PC. */
  isCloudOnly(path: string): boolean;
  /** OneDrive folders of the user (OneDrive, OneDriveCommercial, OneDriveConsumer). */
  oneDriveRoots(): string[];
}

const ONEDRIVE_VARIABLES = ["OneDriveCommercial", "OneDriveConsumer", "OneDrive"];

function oneDriveFromEnv(env: Record<string, string | undefined>): string[] {
  const roots: string[] = [];
  for (const name of ONEDRIVE_VARIABLES) {
    const value = env[name]?.trim();
    if (value && !isUncPath(value)) roots.push(normalizePath(value));
  }
  return roots;
}

/** A PC described by environment variables only (isolated runs, other systems, and the fallback when the Windows calls fail). */
export function envPlatform(env: Record<string, string | undefined>, home: string, opts: { drives?: string[]; cloudOnly?: (path: string) => boolean } = {}): DiscoverPlatform {
  const profile = normalizePath(env.USERPROFILE?.trim() || home);
  return {
    knownFolders: () => ({ home: profile, documents: joinPath(profile, "Documents"), desktop: joinPath(profile, "Desktop"), downloads: joinPath(profile, "Downloads") }),
    fixedDrives: () => opts.drives ?? [],
    isCloudOnly: opts.cloudOnly ?? (() => false),
    oneDriveRoots: () => oneDriveFromEnv(env),
  };
}

/**
 * The real PC on Windows: known folders from SHGetKnownFolderPath (environment variables when a call fails), fixed
 * drives from GetDriveType. An isolated run (--home) never asks the real PC.
 */
export function defaultPlatform(ctx: Pick<Ctx, "env" | "home" | "isolated">): DiscoverPlatform {
  // An isolated run keeps only its own profile: the real user's OneDrive variables must not leak into it.
  const fallback = envPlatform(ctx.isolated ? { USERPROFILE: ctx.home } : ctx.env, ctx.home);
  if (ctx.isolated || process.platform !== "win32") return fallback;
  const folder = (name: "profile" | "documents" | "desktop" | "downloads", fromEnv: string | null) => {
    const path = api.knownFolderPath(name);
    return path ? normalizePath(path) : fromEnv;
  };
  return {
    knownFolders: () => {
      const env = fallback.knownFolders();
      return { home: folder("profile", env.home) ?? env.home, documents: folder("documents", env.documents), desktop: folder("desktop", env.desktop), downloads: folder("downloads", env.downloads) };
    },
    fixedDrives: () => api.fixedDriveRoots(),
    isCloudOnly: (path) => api.isCloudOnly(path),
    oneDriveRoots: fallback.oneDriveRoots,
  };
}
