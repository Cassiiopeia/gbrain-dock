// Whose gbrain this is: the record gbrain-dock writes when it installs gbrain (or when the user asks it to take over), and the one-time check of records older versions left.
// An equal spec or ref proves nothing: a hand-installed gbrain uses the same install line.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import type { Ctx } from "./context.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import { findGbrainCli } from "./gbrain.ts";

/** dock-install: gbrain-dock ran the install. user-requested: the user pressed Update/Replace. unverified-legacy: a record without proof (see settleLegacyInstallRecord). */
export type InstallRecordSource = "dock-install" | "user-requested" | "unverified-legacy";

const TRUSTED_SOURCES: readonly string[] = ["dock-install", "user-requested"];

/** Largest log file read when looking for the install line (rotated logs are 5 MB). */
const MAX_LOG_BYTES_READ = 8 * 1024 * 1024;

/** "<ref> from <registry>: <cli path>", the line the install writes when bun finished. */
const INSTALL_LINE = /\binstalled \S+ from \S+: (.+)$/gm;

/** gbrain-installed-by-dock.json: the proof that this copy is gbrain-dock's to replace. */
export function gbrainInstallMarkerPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "gbrain-installed-by-dock.json");
}

function readInstallRecordSource(ctx: Pick<Ctx, "stateDir">): { isPresent: boolean; source: string | null; installedAt: string | null } {
  const read = readJsonObject(gbrainInstallMarkerPath(ctx));
  if (read.state === "missing") return { isPresent: false, source: null, installedAt: null };
  const fields = read.state === "ok" ? read.value : {};
  return { isPresent: true, source: typeof fields.source === "string" ? fields.source : null, installedAt: typeof fields.installedAt === "string" ? fields.installedAt : null };
}

/** True when gbrain-dock installed this gbrain or the user asked it to manage it; a record without a source (older versions guessed it) does not count. */
export function isGbrainInstalledByDock(ctx: Pick<Ctx, "stateDir">): boolean {
  const { source } = readInstallRecordSource(ctx);
  return source !== null && TRUSTED_SOURCES.includes(source);
}

/** Time of the first install gbrain-dock ran here: the record keeps it across updates; a log-proven old install passes the time its log line shows. */
export function readFirstInstalledAt(ctx: Pick<Ctx, "stateDir">): string | null {
  const read = readJsonObject(gbrainInstallMarkerPath(ctx));
  if (read.state !== "ok") return null;
  const first = read.value.firstInstalledAt ?? read.value.installedAt;
  return typeof first === "string" ? first : null;
}

/** True only when gbrain-dock itself ran the install; isGbrainInstalledByDock also counts a gbrain the user asked it to manage. */
export function isGbrainInstallRunByDock(ctx: Pick<Ctx, "stateDir">): boolean {
  return readInstallRecordSource(ctx).source === "dock-install";
}

export function markGbrainInstalledByDock(ctx: Ctx, firstInstalledAt?: string | null): void {
  // An update rewrites the record: the first install time stays, so a brain made after the first install is still recognised
  const first = firstInstalledAt ?? (isGbrainInstallRunByDock(ctx) ? readFirstInstalledAt(ctx) : null) ?? ctx.now().toISOString();
  writeJsonAtomic(gbrainInstallMarkerPath(ctx), { installedAt: ctx.now().toISOString(), firstInstalledAt: first, source: "dock-install", ref: ctx.config.gbrain.pinnedRef });
}

/** The user pressed Update on a gbrain gbrain-dock did not install: from here on gbrain-dock manages it. Keeps a stronger record as it is. */
export function markGbrainManagedAtUserRequest(ctx: Ctx): void {
  if (isGbrainInstalledByDock(ctx)) return;
  writeJsonAtomic(gbrainInstallMarkerPath(ctx), { installedAt: ctx.now().toISOString(), source: "user-requested" });
}

function logFilesOf(ctx: Pick<Ctx, "stateDir">): string[] {
  const dir = join(ctx.stateDir, "logs");
  try {
    return readdirSync(dir).filter((name) => /\.log(\.\d+)?$/.test(name)).map((name) => join(dir, name));
  } catch {
    // No log folder: gbrain-dock never wrote an install line here.
    return [];
  }
}

/** Leading ISO time of a log line ("2026-12-15T09:00:00.000Z INFO [..] ..."), or null for a bare line. */
function lineTimeAt(text: string, index: number): string | null {
  const first = text.slice(text.lastIndexOf("\n", index - 1) + 1, index).split(" ")[0];
  return Number.isFinite(Date.parse(first)) ? first : null;
}

/** What the gbrain-dock logs show about the install of the gbrain at `cliPath`: whether gbrain-dock ran it, and the earliest time a line gives. */
function findDockInstallInLogs(ctx: Pick<Ctx, "stateDir">, cliPath: string): { isFound: boolean; firstAt: string | null } {
  const wanted = normalize(cliPath).toLowerCase();
  let isFound = false;
  let firstAt: string | null = null;
  for (const file of logFilesOf(ctx)) {
    try {
      if (statSync(file).size > MAX_LOG_BYTES_READ) continue;
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(INSTALL_LINE)) {
        if (normalize(match[1].trim()).toLowerCase() !== wanted) continue;
        isFound = true;
        const at = lineTimeAt(text, match.index ?? 0);
        if (at && (!firstAt || Date.parse(at) < Date.parse(firstAt))) firstAt = at;
      }
    } catch {
      // An unreadable log is no proof either way.
    }
  }
  return { isFound, firstAt };
}

export type LegacyRecordOutcome = "trusted" | "verified-by-install-log" | "not-trusted" | "no-record";

/**
 * Once per start: a record older versions left (no source) is trusted only when a log shows gbrain-dock ran that install; any other
 * one is the user's gbrain again, and the record is kept with source "unverified-legacy" (nothing is deleted).
 */
export function settleLegacyInstallRecord(ctx: Ctx): LegacyRecordOutcome {
  const record = readInstallRecordSource(ctx);
  if (record.source && TRUSTED_SOURCES.includes(record.source)) return "trusted";
  if (record.source === "unverified-legacy") return "not-trusted";
  const cli = findGbrainCli(ctx);
  const install = cli && existsSync(cli) ? findDockInstallInLogs(ctx, cli) : null;
  if (install?.isFound) {
    // The install time is the log line's, not now: a brain made after that install is gbrain-dock's, one made before it is the user's
    markGbrainInstalledByDock(ctx, install.firstAt);
    return "verified-by-install-log";
  }
  if (!record.isPresent) return "no-record";
  // The old time stays in the file (claimedAt) so nothing about the old record is lost
  writeJsonAtomic(gbrainInstallMarkerPath(ctx), { installedAt: ctx.now().toISOString(), source: "unverified-legacy", claimedAt: record.installedAt });
  return "not-trusted";
}
