// Identity of the installed gbrain: where bun keeps it, which version and commit it is, and how two builds compare.

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import { findGbrainCli } from "./gbrain.ts";

export interface GbrainBuild {
  version: string | null;
  /** Full or short commit sha; null when unknown. */
  commit: string | null;
}

export interface VersionRecord {
  ref: string;
  commit: string | null;
  version: string | null;
  installedAt: string;
}

/** Where bun keeps the global gbrain: <bunInstall>/install/global/node_modules/gbrain. */
export interface GbrainPackageLocation {
  bunInstall: string;
  globalDir: string;
  packageDir: string;
}

export function gbrainVersionRecordPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "gbrain-version.json");
}

/** gbrain versions have four numeric parts (0.60.794.0); compares any count of dot-separated numbers. */
export function compareGbrainVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const parts = v.trim().replace(/^v/, "").split(/[.+-]/);
    return parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa.some(Number.isNaN) || pb.some(Number.isNaN)) throw new DockError("bad_version", `not a gbrain version: ${pa.some(Number.isNaN) ? a : b}`);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

export function isSameCommit(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x.startsWith(y) || y.startsWith(x);
}

export function isSameBuild(a: GbrainBuild | null, b: GbrainBuild | null): boolean {
  if (!a || !b) return false;
  if (a.commit && b.commit) return isSameCommit(a.commit, b.commit);
  return !!a.version && a.version === b.version;
}

function isSymbolicLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    // Unreadable: treated as a plain folder, the caller's own checks report what is wrong.
    return false;
  }
}

/** The bun global folder holding gbrain; null when gbrain is not a bun global install (e.g. a source checkout). */
export function locateGbrainPackage(ctx: Ctx): GbrainPackageLocation | null {
  const cli = findGbrainCli(ctx);
  if (!cli) return null;
  const packageDir = dirname(dirname(cli));
  const nodeModules = dirname(packageDir);
  const globalDir = dirname(nodeModules);
  const installDir = dirname(globalDir);
  if (basename(packageDir) !== "gbrain" || basename(nodeModules) !== "node_modules" || basename(globalDir) !== "global" || basename(installDir) !== "install") return null;
  // A linked folder (bun link onto a git clone) is the user's own source: an update must never replace it.
  if (isSymbolicLink(packageDir)) return null;
  return { bunInstall: dirname(installDir), globalDir, packageDir };
}

export function readVersionFile(packageDir: string): string | null {
  const pkg = readJsonObject(join(packageDir, "package.json"));
  if (pkg.state === "ok" && typeof pkg.value.version === "string") return pkg.value.version;
  try {
    return readFileSync(join(packageDir, "VERSION"), "utf8").trim() || null;
  } catch {
    // Neither package.json nor VERSION names a version: unknown.
    return null;
  }
}

/** The commit bun resolved for gbrain, from bun.lock ("gbrain@github:owner/repo#<sha>"). */
export function lockedCommit(globalDir: string): string | null {
  try {
    const lock = readFileSync(join(globalDir, "bun.lock"), "utf8");
    return /"gbrain@github:[^#"]+#([0-9a-f]{7,40})"/i.exec(lock)?.[1] ?? null;
  } catch {
    // No lock file (or unreadable): the commit is unknown.
    return null;
  }
}

export function readVersionRecord(ctx: Pick<Ctx, "stateDir">): VersionRecord | null {
  const read = readJsonObject(gbrainVersionRecordPath(ctx));
  return read.state === "ok" ? (read.value as unknown as VersionRecord) : null;
}

/** Installed gbrain: version from its package.json, commit from gbrain-dock's record (when it matches) or bun.lock. */
export function readInstalledGbrain(ctx: Ctx, location: GbrainPackageLocation | null = locateGbrainPackage(ctx)): (GbrainBuild & { ref: string | null }) | null {
  if (!location || !existsSync(location.packageDir)) return null;
  const version = readVersionFile(location.packageDir);
  const record = readVersionRecord(ctx);
  const locked = lockedCommit(location.globalDir);
  const isRecordCurrent = !!record && record.version === version && (!locked || !record.commit || isSameCommit(record.commit, locked));
  return { version, commit: isRecordCurrent && record!.commit ? record!.commit : locked, ref: isRecordCurrent ? record!.ref : null };
}

export function writeVersionRecord(ctx: Ctx, record: VersionRecord): void {
  writeJsonAtomic(gbrainVersionRecordPath(ctx), record);
}

/** Written when gbrain-dock itself installs gbrain: the proof that this copy is gbrain-dock's to replace. */
export function gbrainInstallMarkerPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "gbrain-installed-by-dock.json");
}

export function markGbrainInstalledByDock(ctx: Ctx): void {
  writeJsonAtomic(gbrainInstallMarkerPath(ctx), { installedAt: ctx.now().toISOString() });
}

/** What bun recorded for gbrain in the global package.json (e.g. "github:garrytan/gbrain#stable"); null when there is none. */
function globalGbrainSpec(globalDir: string): string | null {
  const manifest = readJsonObject(join(globalDir, "package.json"));
  const dependencies = manifest.state === "ok" ? (manifest.value.dependencies as Record<string, unknown> | undefined) : undefined;
  const spec = dependencies?.gbrain;
  return typeof spec === "string" ? spec : null;
}

/**
 * Older gbrain-dock versions left no marker. A bun global gbrain installed with exactly the spec gbrain-dock installs
 * (gbrain.pinnedRef) is gbrain-dock's: the marker is written without asking. Returns true when it was written.
 */
export function markLegacyDockInstall(ctx: Ctx): boolean {
  if (isGbrainInstalledByDock(ctx)) return false;
  const location = locateGbrainPackage(ctx);
  if (!location || globalGbrainSpec(location.globalDir) !== ctx.config.gbrain.pinnedRef) return false;
  markGbrainInstalledByDock(ctx);
  return true;
}

/** True when gbrain-dock installed (or already updated) this gbrain; a gbrain the user installed first is only updated on request. */
export function isGbrainInstalledByDock(ctx: Pick<Ctx, "stateDir">): boolean {
  return existsSync(gbrainInstallMarkerPath(ctx)) || readVersionRecord(ctx) !== null;
}
