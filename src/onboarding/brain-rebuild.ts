// The folder a brain was copied from is gone, and gbrain releases a source only from a folder that is there. It is
// rebuilt at its old place from the copy, gbrain accepts it as a recreated root (`--confirm-relocated-root`: only the
// inode and birth time are not compared), and it is removed again. The record says what was made before it is made,
// so only that is ever removed: never a changed or unknown file, never a folder that is not empty.

import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, parse, relative, resolve, sep } from "node:path";
import { compareGbrainVersions } from "../backup/create.ts";
import type { Ctx } from "../core/context.ts";
import { sha256, readJsonObject } from "../core/fsutil.ts";
import { m } from "../core/i18n.ts";
import { envPlatform } from "../maintenance/doc-discover-platform.ts";
import { fixedDriveRoots, isUsbDrive } from "../maintenance/doc-discover-winapi.ts";
import { listFiles } from "./brain-import.ts";
import type { RebuiltFolder, RepairRefusal } from "./brain-repair-record.ts";

/** gbrain versions this was run with; outside them the brain is left as it is. */
export const REBUILD_TESTED = { from: "0.60.887.0", to: "0.60.893.0" };

/** Said in the folder while it is there. Outside every source folder, so it is no page and no part of what gbrain compares. */
const NOTE_NAME = "GBRAIN-DOCK-temporary-folder.txt";

export const isTestedForRebuild = (version: string): boolean => compareGbrainVersions(version, REBUILD_TESTED.from) >= 0 && compareGbrainVersions(version, REBUILD_TESTED.to) <= 0;

/** Folder names of the sync programs: what is made there would be sent elsewhere, or may not be there in full. */
const SYNCED = /^(OneDrive.*|Dropbox|Google ?Drive|My Drive|iCloud ?Drive|Mobile Documents|CloudStorage)$/i;

const same = (a: string, b: string) => (process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));

/** The reservation gbrain keeps beside a source folder's stamp, by its file name; null when the two do not name `folder`. */
function reservationOf(copied: string, folder: string): string | null {
  const stamp = readJsonObject(join(copied, ".gbrain-owner.json"));
  if (stamp.state !== "ok" || typeof stamp.value.root !== "string" || !same(stamp.value.root, folder)) return null;
  const beside = dirname(copied);
  return readdirSync(beside).find((name) => {
    if (!name.startsWith(".gbrain-owner-")) return false;
    const reservation = readJsonObject(join(beside, name));
    return reservation.state === "ok" && reservation.value.token === stamp.value.token && typeof reservation.value.root === "string" && same(reservation.value.root, folder);
  }) ?? null;
}

/** Whether the copy holds this folder of the old brain, stamped as the one that stood there. */
export function isProvenCopy(copy: string, original: string, folder: string): boolean {
  const copied = join(copy, relative(original, folder));
  return existsSync(copied) && reservationOf(copied, folder) !== null;
}

function nearestExisting(path: string): string {
  let at = resolve(path);
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  return at;
}

/** Why nothing may be made at `original`; null when it is a place on a fixed local disk that can be written. */
function placeRefusal(ctx: Ctx, original: string): RepairRefusal | null {
  if (original.startsWith("\\\\") || original.startsWith("//")) return "drive";
  if (process.platform === "darwin" && original.startsWith("/Volumes/")) return "drive";
  // A USB disk is often reported as a fixed one
  if (process.platform === "win32" && !ctx.isolated && (!fixedDriveRoots().some((root) => same(root, parse(original).root)) || isUsbDrive(original[0]!))) return "drive";
  const synced = envPlatform(ctx.isolated ? { USERPROFILE: ctx.home } : ctx.env, ctx.home).oneDriveRoots();
  const lower = resolve(original).toLowerCase() + sep;
  if (original.split(/[\\/]/).some((part) => SYNCED.test(part)) || synced.some((root) => lower.startsWith(resolve(root).toLowerCase() + sep))) return "cloud";
  const nearest = nearestExisting(original);
  for (let at = nearest; dirname(at) !== at; at = dirname(at)) if (lstatSync(at).isSymbolicLink()) return "link";
  if (process.platform !== "win32" && statSync(nearest).dev !== statSync(ctx.home).dev) return "drive";
  try {
    accessSync(nearest, constants.W_OK);
  } catch {
    return "readonly";
  }
  return null;
}

/** What stands at a path. A path that cannot be looked at is not an empty one. */
function placeOf(path: string): "empty" | "taken" | "unreadable" {
  try {
    lstatSync(path);
    return "taken";
  } catch (error) {
    // Only "no such entry" is empty. ENOTDIR: a file stands where a folder of the path was; anything else cannot be looked at
    const { code } = error as NodeJS.ErrnoException;
    return code === "ENOENT" ? "empty" : code === "ENOTDIR" ? "taken" : "unreadable";
  }
}

const isConnected = (path: string): boolean => {
  const volume = process.platform === "darwin" ? /^\/Volumes\/[^/]+/.exec(path)?.[0] : undefined;
  return existsSync(parse(path).root) && (!volume || existsSync(volume));
};

/**
 * Whether `folder`, a source folder that is not there, belonged to a brain folder that is gone. null when it may only
 * be out of reach or the brain around it is still there. A folder is made again only where nothing at all stands.
 */
export function goneOriginal(ctx: Ctx, copy: string, folder: string): { original: string; refused: RepairRefusal | null } | null {
  const parts = resolve(folder).split(sep);
  const at = parts.lastIndexOf("content");
  const brain = parts[at + 1];
  if (at < 1 || !brain || !existsSync(join(copy, "content", brain))) return null;
  const original = parts.slice(0, at).join(sep);
  if (!isConnected(original)) return { original, refused: "notConnected" };
  const place = placeOf(original);
  if (place === "unreadable" || ["config.json", "brain.pglite", join("content", brain)].some((name) => existsSync(join(original, name)))) return null;
  // A file higher up in the path takes the place as well
  if (place === "taken" || !statSync(nearestExisting(original)).isDirectory()) return { original, refused: "occupied" };
  return { original, refused: placeRefusal(ctx, original) ?? (isProvenCopy(copy, original, folder) ? null : "unproven") };
}

/** What a rebuild of these source folders will make at `original`, read from the copy; nothing is written. */
export function planRebuild(copy: string, original: string, folders: string[]): RebuiltFolder {
  const parents: string[] = [];
  for (let at = dirname(original); !existsSync(at) && dirname(at) !== at; at = dirname(at)) parents.unshift(at);
  const paths = new Set<string>();
  for (const folder of folders) {
    const copied = join(copy, relative(original, folder));
    for (const path of listFiles(copied, () => false)) paths.add(relative(copy, path));
    // gbrain keeps its reservation one level up, outside the source folder
    const reservation = reservationOf(copied, folder);
    if (reservation) paths.add(relative(copy, join(dirname(copied), reservation)));
  }
  const note = m("brainRepair.note") + "\n";
  const files = [{ path: NOTE_NAME, sha: sha256(note), text: note }, ...[...paths].map((path) => ({ path, sha: sha256(readFileSync(join(copy, path))) }))];
  return { container: original, parents, files };
}

const identity = (path: string) => {
  const stat = statSync(path, { bigint: true });
  return `${stat.dev}:${stat.ino}`;
};

export const isOwnFolder = (made: RebuiltFolder): boolean => made.identity !== undefined && existsSync(made.container) && identity(made.container) === made.identity;

/**
 * Makes the folder the record already names. `save` writes the record as soon as the folder has an identity. A folder
 * left by an earlier try is filled up: what is already in it is not written over.
 */
export function rebuild(copy: string, made: RebuiltFolder, save: (made: RebuiltFolder) => void): void {
  if (!isOwnFolder(made)) {
    // One folder at a time, each failing when something is there
    for (const parent of made.parents) if (!existsSync(parent)) mkdirSync(parent);
    mkdirSync(made.container);
    made.identity = identity(made.container);
    save(made);
  }
  for (const file of made.files) {
    const to = join(made.container, file.path);
    if (existsSync(to)) continue;
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, file.text ?? readFileSync(join(copy, file.path)), { flag: "wx" });
  }
}

const removeIfEmpty = (folder: string): void => {
  if (existsSync(folder) && !lstatSync(folder).isSymbolicLink() && readdirSync(folder).length === 0) rmdirSync(folder);
};

/**
 * Removes what was made, one recorded and unchanged file at a time, then the folders that are empty. Returns how many
 * files stay: changed since (gbrain rewrites its owner records), unknown, or in a folder that is not the one made.
 */
export function removeRebuilt(made: RebuiltFolder): number {
  if (!existsSync(made.container)) return 0;
  const folders = new Set<string>();
  // A folder without a recorded identity is from a cut right after it was made: removed only when empty
  if (isOwnFolder(made)) {
    for (const file of made.files) {
      const path = join(made.container, file.path);
      for (let at = dirname(path); at.length > made.container.length; at = dirname(at)) folders.add(at);
      if (existsSync(path) && lstatSync(path).isFile() && sha256(readFileSync(path)) === file.sha) unlinkSync(path);
    }
  }
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) removeIfEmpty(folder);
  removeIfEmpty(made.container);
  // gbrain's lock files are its own, made at the old place for every save: not something that was left behind
  const left = existsSync(made.container) ? listFiles(made.container, () => false).filter((path) => !relative(made.container, path).startsWith(`persistence${sep}`)).length : 0;
  for (const parent of [...made.parents].reverse()) removeIfEmpty(parent);
  return left;
}
