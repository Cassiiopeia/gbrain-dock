// macOS self update: fetch the dmg, check the app inside it, then exchange the two app bundles in one atomic step.
// The app path never stops existing, so an interrupted update or a restart still finds an app to open.
// The replaced app is kept, hidden, for "go back".

import { accessSync, constants, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { basename, dirname, join } from "node:path";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { fetchSetup, fileSha256Stream, httpGet, type UpdateTrust } from "./feed.ts";
import { assertHasSignature, assertSignedFile, type SignedRelease } from "./update-signature.ts";
import { errorMessage } from "./errors.ts";
import { spawnHidden, spawnHiddenSync } from "./hidden-process.ts";
import { DISPLAY_NAME } from "./product.ts";

/** Hidden folder next to the app (same volume, or the exchange is not possible). It holds the new app, then the old one. */
const STAGING_DIR_NAME = ".gbrain-dock-update";
/** Hidden folder next to the app (Finder and Spotlight skip it): the one previous version "go back" restores. */
const PREVIOUS_DIR_NAME = ".gbrain-dock-previous";
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
/** renamex_np flag: the two paths trade places atomically (APFS). */
const RENAME_SWAP = 0x2;

export interface MacApp {
  /** The .app folder this process runs from. */
  appPath: string;
  /** Its program, relative to the app folder. */
  program: string;
  teamId: string;
  bundleId: string;
}

export const macBundleOf = (execPath: string): string | null => /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1] ?? null;

export const macStagingDir = (appPath: string): string => join(dirname(appPath), STAGING_DIR_NAME);

export const macPreviousApp = (appPath: string): string => join(dirname(appPath), PREVIOUS_DIR_NAME, basename(appPath));

/** Version of an app bundle from its Info.plist; null when there is no app or no readable version. */
function macAppVersion(appPath: string): string | null {
  const plist = join(appPath, "Contents", "Info.plist");
  if (!existsSync(plist)) return null;
  const read = spawnHiddenSync(["/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", plist], { stdout: "pipe", stderr: "ignore" });
  return read.exitCode === 0 ? read.stdout!.toString().trim() || null : null;
}

/** The kept previous app of the app this process runs from, when its version differs from `current`. */
export function keptMacApp(execPath: string, current: string): { path: string; version: string } | null {
  const appPath = macBundleOf(execPath);
  if (!appPath) return null;
  const path = macPreviousApp(appPath);
  const version = macAppVersion(path);
  return version && version !== current ? { path, version } : null;
}

async function runTool(command: string[]): Promise<{ code: number; output: string }> {
  const child = spawnHidden(command, { stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(child.stdout as ReadableStream).text(), new Response(child.stderr as ReadableStream).text()]);
  return { code: await child.exited, output: `${out}${err}`.trim() };
}

/** Developer ID team and bundle id of a signed app; null when it is unsigned or signed ad hoc. */
async function signatureOf(appPath: string): Promise<{ teamId: string; bundleId: string } | null> {
  const { code, output } = await runTool(["/usr/bin/codesign", "-dv", "--verbose=4", appPath]);
  const teamId = /^TeamIdentifier=([A-Z0-9]+)$/m.exec(output)?.[1];
  const bundleId = /^Identifier=(.+)$/m.exec(output)?.[1];
  return code === 0 && teamId && bundleId ? { teamId, bundleId } : null;
}

/** The app that can replace itself: signed, not translocated by Gatekeeper, in a folder this user may write. */
export async function replaceableMacApp(execPath: string): Promise<MacApp | null> {
  const appPath = macBundleOf(execPath);
  if (!appPath || appPath.includes("/AppTranslocation/")) return null;
  try {
    accessSync(dirname(appPath), constants.W_OK);
    accessSync(appPath, constants.W_OK);
  } catch {
    // Installed by another user: the download button is offered instead.
    return null;
  }
  const signature = await signatureOf(appPath);
  return signature ? { appPath, program: execPath.slice(appPath.length + 1), ...signature } : null;
}

/** Every check before the running app is touched: a failure leaves it exactly as it was. */
async function assertGoodApp(staged: string, app: MacApp, version: string): Promise<void> {
  const refuse = (why: string) => new DockError("update_rejected", `the downloaded app was not installed: ${why}`);
  const verified = await runTool(["/usr/bin/codesign", "--verify", "--deep", "--strict", staged]);
  if (verified.code !== 0) throw refuse(`its signature is not valid (${verified.output})`);
  const signature = await signatureOf(staged);
  if (signature?.teamId !== app.teamId || signature.bundleId !== app.bundleId) throw refuse("it is signed by someone else or is a different app");
  const assessed = await runTool(["/usr/sbin/spctl", "--assess", "--type", "execute", "--verbose=2", staged]);
  if (assessed.code !== 0) throw refuse(`macOS does not accept it (${assessed.output})`);
  const plist = await runTool(["/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", join(staged, "Contents", "Info.plist")]);
  if (plist.output !== version) throw refuse(`it is version ${plist.output}, not ${version}`);
  const started = await runTool([join(staged, app.program), "--version"]);
  if (started.code !== 0 || !started.output.includes(`"${version}"`)) throw refuse(`it does not start (exit ${started.code})`);
}

/** The same checks for the kept previous app before it trades places with the running one. */
export async function assertKeptApp(app: MacApp, current: string): Promise<{ path: string; version: string }> {
  const kept = keptMacApp(join(app.appPath, app.program), current);
  if (!kept) throw new DockError("no_previous_version", `${macPreviousApp(app.appPath)} does not exist; nothing to roll back to`);
  await assertGoodApp(kept.path, app, kept.version);
  return kept;
}

/**
 * After a good update: the replaced app in the staging folder becomes the one kept version (the older one is dropped),
 * then the staging folder goes. Never throws; returns why it could not, for the log.
 */
export function keepPreviousApp(appPath: string, replacedApp: string): string | null {
  const kept = macPreviousApp(appPath);
  try {
    rmSync(dirname(kept), { recursive: true, force: true });
    mkdirSync(dirname(kept), { recursive: true });
    renameSync(replacedApp, kept);
  } catch (error) {
    // The update itself is good: the reason goes to the log and the staging folder is still removed.
    removeMacStaging(appPath);
    return errorMessage(error);
  }
  return removeMacStaging(appPath);
}

/** Downloads and checks the release; returns the staged app, ready to trade places with the running one. */
export async function stageMacApp(ctx: Ctx, app: MacApp, release: SignedRelease & { url: string; sha256: string; feedUrl: string }, trust?: UpdateTrust): Promise<string> {
  assertHasSignature(release);
  const staging = macStagingDir(app.appPath);
  const dmg = join(staging, "update.dmg");
  const mount = join(staging, "mount");
  const bundleName = basename(app.appPath);
  const staged = join(staging, bundleName);
  const leftover = removeMacStaging(app.appPath);
  if (leftover) throw new DockError("update_rejected", `an earlier update left files that cannot be removed (${leftover}); nothing was replaced`);
  mkdirSync(staging, { recursive: true });
  try {
    const response = await httpGet(release.url, await fetchSetup(ctx, release.feedUrl, trust), DOWNLOAD_TIMEOUT_MS);
    if (!response.ok || !response.body) throw new DockError("download_failed", `GET ${release.url} answered ${response.status}`);
    await Bun.write(dmg, response);
    const actual = await fileSha256Stream(dmg);
    if (actual !== release.sha256) throw new DockError("sha256_mismatch", `downloaded dmg has sha256 ${actual}, latest.json says ${release.sha256}; nothing was replaced`);
    // A refusal leaves through the catch below, which removes the staging folder with the dmg.
    await assertSignedFile(dmg, release, trust?.keys);
    mkdirSync(mount);
    const attached = await runTool(["/usr/bin/hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", mount, dmg]);
    if (attached.code !== 0) throw new DockError("update_rejected", `the dmg cannot be opened: ${attached.output}`);
    try {
      // In the dmg the app has its release name; here it keeps the name the person gave it.
      const copied = await runTool(["/usr/bin/ditto", join(mount, `${DISPLAY_NAME}.app`), staged]);
      if (copied.code !== 0 || !existsSync(staged)) throw new DockError("update_rejected", `the app could not be copied out of the dmg: ${copied.output}`);
    } finally {
      await runTool(["/usr/bin/hdiutil", "detach", mount, "-force"]);
    }
    rmSync(dmg, { force: true });
    await assertGoodApp(staged, app, release.version);
    return staged;
  } catch (error) {
    // Nothing was exchanged yet: the half-filled staging folder goes, the reason is passed on.
    removeMacStaging(app.appPath);
    throw error;
  }
}

/** The two bundles trade places; calling it again puts them back. */
export function swapMacApps(appPath: string, otherPath: string): void {
  const libc = dlopen("libSystem.B.dylib", { renamex_np: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.i32 } });
  // Held in variables so the bytes outlive the call.
  const first = Buffer.from(`${appPath}\0`);
  const second = Buffer.from(`${otherPath}\0`);
  const swapStatus = libc.symbols.renamex_np(ptr(first), ptr(second), RENAME_SWAP);
  libc.close();
  if (swapStatus !== 0) throw new DockError("replace_failed", `cannot exchange ${appPath} with the new version (the disk may not support it); nothing was replaced`);
}

/**
 * Drops the staging folder (old app after a good update, leftovers of an interrupted one). Never throws: cleaning up must
 * not stop the start or change an update's result. Returns why it could not, for the log.
 */
export function removeMacStaging(appPath: string | null): string | null {
  if (!appPath) return null;
  const staging = macStagingDir(appPath);
  if (!existsSync(staging)) return null;
  try {
    // An update killed while copying leaves the dmg attached: it is read only and blocks the removal.
    const mount = join(staging, "mount");
    if (existsSync(mount)) spawnHiddenSync(["/usr/bin/hdiutil", "detach", mount, "-force"], { stdout: "ignore", stderr: "ignore" });
    rmSync(staging, { recursive: true, force: true });
    return null;
  } catch (error) {
    // Left for the next start; the reason goes to the log.
    return errorMessage(error);
  }
}
