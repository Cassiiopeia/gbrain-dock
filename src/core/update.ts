// Self-update of the installed gbrain-dock.exe from the release feed (see feed.ts). ctx.installDir holds gbrain-dock.exe, gbrain-dock.old.exe
// (the one rollback target), gbrain-dock.new.exe (download in progress) and gbrain-dock.release.json (written by gbrain-dock and the npx installer).
// Nothing outside ctx.installDir is replaced; the running bun.exe or a dist/gbrain-dock.exe is never touched.

import { existsSync, linkSync, lstatSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ENGINE_TOKEN_HEADER, DockError, type CommandResult, type QueueSnapshot } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { engineApiUrl, RELEASES_PAGE } from "./endpoints.ts";
import { hostPlatform, type Platform } from "./platform.ts";
import { isSameFile } from "./same-file.ts";
import { assertKeptApp, keptMacApp, replaceableMacApp, swapMacApps } from "./mac-update.ts";
import { fetchFeed, fetchSetup, fileSha256Stream, httpGet, type ReleaseFeed, type UpdateTrust } from "./feed.ts";
import { assertHasSignature, assertSignedFile, type SignedRelease } from "./update-signature.ts";
import { readJsonObject, readText, writeJsonAtomic } from "./fsutil.ts";
import { compareSemver } from "./semver.ts";
import { VERSION } from "../version.ts";

export { compareSemver, isSemver } from "./semver.ts";
export { DEFAULT_UPDATE_SOURCE, feedUrl, fetchFeed, validateFeed, type ReleaseFeed } from "./feed.ts";

export const SWAP_EXE_NAME = "gbrain-dock.swap.exe";
export const EXE_NAME = "gbrain-dock.exe";
export const OLD_EXE_NAME = "gbrain-dock.old.exe";
export const NEW_EXE_NAME = "gbrain-dock.new.exe";
export const RELEASE_MARKER = "gbrain-dock.release.json";

export interface ReleaseMarker {
  version: string;
  sha256: string;
  previous: { version: string; sha256: string } | null;
  installedAt: string;
  by: string;
}

export type UpdateAction = "update" | "up_to_date" | "downgrade_refused" | "rollback" | "no_previous";

export interface UpdatePlan {
  current: string;
  feedUrl: string | null;
  latest: ReleaseFeed | null;
  action: UpdateAction;
  installDir: string;
  target: string;
  installed: { exists: boolean; marker: ReleaseMarker | null };
  previous: { exists: boolean; version: string | null };
  /** The binary this process runs from; replaced only when it is <installDir>\gbrain-dock.exe. */
  runningExe: string;
  runningInstalled: boolean;
  queue: QueueCheck;
  /** supported: the exe can be replaced in place; otherwise manualUrl is where the new version is downloaded (macOS dmg). */
  selfUpdate: { supported: boolean; manualUrl: string | null };
}

export interface UpdateResult extends UpdatePlan {
  applied: boolean;
  installedVersion: string | null;
}

export interface QueueCheck {
  /** none: no supervisor answered; idle/busy: the supervisor's queue state. */
  state: "none" | "idle" | "busy";
  detail: string | null;
}

export interface UpdateOptions {
  /** Version of the running gbrain-dock (defaults to the build VERSION). */
  currentVersion?: string;
  /** Feed URL override (--source). */
  source?: string;
  /** Queue state supplier; serve passes its own queue so it does not call itself over HTTP. */
  queue?: () => Promise<QueueSnapshot | null>;
  /** Timeout of the latest.json request in ms (default 15 s). */
  timeoutMs?: number;
  /** Label written into gbrain-dock.release.json. */
  by?: string;
  trust?: UpdateTrust;
}

/** Ask a running `gbrain-dock serve` (if any) for its maintenance queue. No answer means no supervisor. */
export async function supervisorQueue(ctx: Ctx): Promise<QueueSnapshot | null> {
  const token = readText(join(ctx.stateDir, "run", "ui-token"))?.trim();
  if (!token) return null;
  let response: Response;
  try {
    response = await fetch(`${engineApiUrl(ctx.config.uiPort)}/queue`, {
      headers: { [ENGINE_TOKEN_HEADER]: token },
      signal: AbortSignal.timeout(3000),
    });
  } catch (e) {
    // A serve that is busy and too slow to answer is still running: its exe must not be swapped under it.
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new DockError("queue_unknown", "gbrain-dock serve did not answer in time; refusing to update while its state is unknown", "retry in a minute, or stop gbrain-dock serve first");
    }
    // Nothing answered on the UI port (connection refused): no supervisor is running.
    return null;
  }
  let body: CommandResult<QueueSnapshot> | null = null;
  try {
    body = (await response.json()) as CommandResult<QueueSnapshot>;
  } catch {
    // A non-JSON answer leaves the queue state unknown, which is refused below.
    body = null;
  }
  if (!response.ok || !body?.ok || !body.data) {
    throw new DockError("queue_unknown", `gbrain-dock serve answered ${response.status} for the queue; refusing to update while its state is unknown`, "stop gbrain-dock serve, or retry once it is healthy");
  }
  return body.data;
}

export function queueState(snapshot: QueueSnapshot | null): QueueCheck {
  if (!snapshot) return { state: "none", detail: null };
  const pending = [...(snapshot.running ? [snapshot.running] : []), ...snapshot.queued].filter((job) => job.kind !== "self_update");
  if (pending.length === 0) return { state: "idle", detail: null };
  return { state: "busy", detail: pending.map((job) => `${job.kind}:${job.state}:${job.label}`).join(", ") };
}

export interface Layout {
  dir: string;
  exe: string;
  old: string;
  next: string;
  marker: string;
}

function isStrictlyInside(dir: string, path: string): boolean {
  const rel = relative(resolve(dir), resolve(path));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

export function installLayout(ctx: Ctx): Layout {
  const dir = resolve(ctx.installDir);
  const layout = { dir, exe: join(dir, EXE_NAME), old: join(dir, OLD_EXE_NAME), next: join(dir, NEW_EXE_NAME), marker: join(dir, RELEASE_MARKER) };
  for (const path of [layout.exe, layout.old, layout.next, layout.marker]) {
    if (!isStrictlyInside(dir, path)) throw new DockError("outside_install_dir", `refusing to write outside ${dir}: ${path}`);
  }
  return layout;
}

/** Links could redirect a rename outside the install dir: refuse them. */
export function assertPlainFiles(layout: Layout): void {
  for (const path of [layout.dir, layout.exe, layout.old, layout.next]) {
    let stats;
    try {
      stats = lstatSync(path);
    } catch {
      // A path that does not exist cannot be a link.
      continue;
    }
    if (stats.isSymbolicLink()) throw new DockError("outside_install_dir", `refusing to replace a link: ${path}`, "remove the link and install gbrain-dock.exe into the folder itself");
  }
}

export function readMarker(layout: Layout): ReleaseMarker | null {
  const stored = readJsonObject(layout.marker);
  if (stored.state !== "ok" || typeof stored.value.version !== "string") return null;
  return stored.value as unknown as ReleaseMarker;
}

export async function planUpdate(ctx: Ctx, opts: UpdateOptions & { rollback?: boolean; platform?: Platform; runningExe?: string } = {}): Promise<UpdatePlan> {
  const platform = opts.platform ?? hostPlatform;
  const current = opts.currentVersion ?? VERSION;
  const layout = installLayout(ctx);
  const marker = readMarker(layout);
  const runningExe = resolve(process.execPath);
  // macOS keeps the previous app next to this one; Windows keeps gbrain-dock.old.exe in the install folder.
  const keptApp = platform.isMac ? keptMacApp(opts.runningExe ?? runningExe, current) : null;
  const base = {
    current,
    installDir: layout.dir,
    target: layout.exe,
    installed: { exists: existsSync(layout.exe), marker },
    previous: platform.isMac ? { exists: !!keptApp, version: keptApp?.version ?? null } : { exists: hasPreviousExe(layout), version: marker?.previous?.version ?? null },
    runningExe,
    runningInstalled: isSameFile(runningExe, layout.exe),
  };
  const queue = queueState(await (opts.queue ?? (() => supervisorQueue(ctx)))());
  if (opts.rollback) {
    return { ...base, feedUrl: null, latest: null, action: base.previous.exists ? "rollback" : "no_previous", queue, selfUpdate: { supported: platform.canSelfUpdate || (!!keptApp && !!(await replaceableMacApp(opts.runningExe ?? runningExe))), manualUrl: null } };
  }
  const { url, feed } = await fetchFeed(ctx, opts);
  const order = compareSemver(feed.version, current);
  const action: UpdateAction = order > 0 ? "update" : order === 0 ? "up_to_date" : "downgrade_refused";
  // Windows swaps its exe; a signed app in a writable folder swaps itself on macOS; anything else is downloaded by hand.
  const isSupported = platform.canSelfUpdate || (platform.isMac && action === "update" && !!feed.platforms[platform.feedKey()] && !!(await replaceableMacApp(opts.runningExe ?? runningExe)));
  return { ...base, feedUrl: url, latest: feed, action, queue, selfUpdate: { supported: isSupported, manualUrl: isSupported ? null : platform.manualDownloadUrl(feed) } };
}

export function writeMarker(layout: Layout, marker: ReleaseMarker): void {
  writeJsonAtomic(layout.marker, marker);
}

/** The signed statement of the Windows exe: the only Windows build, whatever the host CPU. */
const windowsRelease = (feed: ReleaseFeed): SignedRelease => ({ version: feed.version, platform: "win32-x64", signature: feed.signature });

/** The downloaded gbrain-dock.new.exe must carry the release signature; otherwise it is deleted. Asked again right before a delayed swap. */
export async function assertDownloaded(plan: UpdatePlan, layout: Layout, trust?: UpdateTrust): Promise<void> {
  try {
    await assertSignedFile(layout.next, windowsRelease(plan.latest!), trust?.keys);
  } catch (e) {
    // A file that did not pass is never left where a later swap could take it.
    rmSync(layout.next, { force: true });
    throw e;
  }
}

/** Downloads the release next to gbrain-dock.exe as gbrain-dock.new.exe and verifies sha256 and signature; a failure deletes the file. */
export async function downloadRelease(ctx: Ctx, plan: UpdatePlan, layout: Layout, trust?: UpdateTrust): Promise<void> {
  const feed = plan.latest!;
  assertHasSignature(windowsRelease(feed));
  const setup = await fetchSetup(ctx, plan.feedUrl!, trust);
  rmSync(layout.next, { force: true });
  const response = await httpGet(feed.url, setup, 10 * 60 * 1000);
  if (!response.ok || !response.body) throw new DockError("download_failed", `GET ${feed.url} answered ${response.status}`);
  await Bun.write(layout.next, response);
  const actual = await fileSha256Stream(layout.next);
  if (actual !== feed.sha256) {
    rmSync(layout.next, { force: true });
    throw new DockError("sha256_mismatch", `downloaded gbrain-dock.exe has sha256 ${actual}, latest.json says ${feed.sha256}; nothing was replaced`);
  }
  await assertDownloaded(plan, layout, trust);
}

/** `next` takes the name `exe`, the program that was there stays as `keep` (which must not exist), and a failure leaves `exe` as it was.
 *  `keep` is made a hard link first: `exe` then names a whole program at every moment, and Windows lets a running program be renamed over. */
export function replaceKeeping(exe: string, next: string, keep: string): void {
  let isLinked = true;
  try {
    linkSync(exe, keep);
  } catch {
    // No hard links on this file system: rename it away instead, and the name is empty until the next rename.
    isLinked = false;
    renameSync(exe, keep);
  }
  try {
    renameSync(next, exe);
  } catch (e) {
    // Undone before the error goes on, so `exe` is left as it was.
    if (isLinked) rmSync(keep, { force: true });
    else renameSync(keep, exe);
    throw e;
  }
}

/** A gbrain-dock.old.exe to go back to. An update cut off before the new exe took its place leaves it as a second name of the current one: that is not one. */
export function hasPreviousExe(layout: Layout): boolean {
  if (!existsSync(layout.old)) return false;
  if (!existsSync(layout.exe)) return true;
  const [old, current] = [layout.old, layout.exe].map((path) => statSync(path, { bigint: true }));
  return old!.ino !== current!.ino || old!.dev !== current!.dev;
}

/** gbrain-dock.new.exe -> gbrain-dock.exe, the replaced one kept as gbrain-dock.old.exe (dropping the older one). */
export function swapIn(layout: Layout): void {
  const hadExe = existsSync(layout.exe);
  if (hadExe) {
    try {
      rmSync(layout.old, { force: true });
    } catch (e) {
      // Windows refuses to delete an exe that is still running; that is the usual cause here.
      rmSync(layout.next, { force: true });
      throw new DockError("old_in_use", `cannot remove ${layout.old} (still running?): ${(e as Error).message}`, "stop the old gbrain-dock process and retry");
    }
  }
  try {
    if (hadExe) replaceKeeping(layout.exe, layout.next, layout.old);
    else renameSync(layout.next, layout.exe);
  } catch (e) {
    throw new DockError("replace_failed", `cannot move the new gbrain-dock.exe into place: ${(e as Error).message}`);
  }
}

export async function applyUpdate(ctx: Ctx, opts: UpdateOptions & { rollback?: boolean; platform?: Platform; runningExe?: string } = {}): Promise<UpdateResult> {
  const platform = opts.platform ?? hostPlatform;
  const plan = await planUpdate(ctx, opts);
  const layout = installLayout(ctx);
  if (plan.queue.state === "busy") {
    throw new DockError("queue_busy", `the maintenance queue is busy (${plan.queue.detail}); not replacing gbrain-dock.exe now`, "retry when the queue is empty: gbrain-dock update --apply");
  }
  assertPlainFiles(layout);
  mkdirSync(layout.dir, { recursive: true });
  const now = ctx.now().toISOString();

  if (opts.rollback && platform.isMac) {
    const app = await replaceableMacApp(opts.runningExe ?? process.execPath);
    if (!app) throw new DockError("no_previous_version", "this app cannot go back by itself; download the earlier version and replace it", RELEASES_PAGE);
    const kept = await assertKeptApp(app, plan.current);
    swapMacApps(app.appPath, kept.path);
    return { ...plan, applied: true, installedVersion: kept.version };
  }
  if (opts.rollback) {
    if (plan.action === "no_previous") throw new DockError("no_previous_version", `${layout.old} does not exist; nothing to roll back to`);
    swapBack(layout, true);
    const restored = rollbackMarker(plan, opts.by ?? "gbrain-dock update", now);
    writeMarker(layout, restored);
    return { ...plan, applied: true, installedVersion: restored.version };
  }

  if (plan.action === "up_to_date") return { ...plan, applied: false, installedVersion: plan.current };
  if (plan.action === "downgrade_refused") {
    throw new DockError("downgrade_refused", `latest.json offers ${plan.latest!.version}, older than the running ${plan.current}; not downgrading`, "use gbrain-dock update --rollback --apply to go back one version");
  }
  // The command swaps only the Windows exe; macOS replaces its app from the running serve (mac-update.ts).
  if (!platform.canSelfUpdate) {
    throw new DockError("manual_update", `version ${plan.latest!.version} is available; download it from ${platform.manualDownloadUrl(plan.latest!)}`, RELEASES_PAGE);
  }
  await downloadRelease(ctx, plan, layout, opts.trust);
  swapIn(layout);
  writeMarker(layout, updateMarker(plan, opts.by ?? "gbrain-dock update", now));
  return { ...plan, applied: true, installedVersion: plan.latest!.version };
}

/** Reverses swapIn (keepBoth false: the newer exe is dropped and gbrain-dock.old.exe becomes gbrain-dock.exe) or performs the
 *  rollback itself (keepBoth true: the two trade places). gbrain-dock.exe names a whole program throughout. */
export function swapBack(layout: Layout, keepBoth: boolean): void {
  const swap = join(layout.dir, SWAP_EXE_NAME);
  rmSync(swap, { force: true });
  try {
    if (existsSync(layout.exe)) replaceKeeping(layout.exe, layout.old, swap);
    else renameSync(layout.old, layout.exe);
  } catch (e) {
    throw new DockError("replace_failed", `cannot restore ${layout.old}: ${(e as Error).message}`);
  }
  if (!existsSync(swap)) return;
  if (!keepBoth) {
    try {
      rmSync(swap, { force: true });
      return;
    } catch {
      // A process of the dropped version may still hold the file; it is kept under the rollback name instead.
    }
  }
  renameSync(swap, layout.old);
}

/** The release marker content after installing the release the plan names. */
export function updateMarker(plan: UpdatePlan, by: string, now: string): ReleaseMarker {
  const installed = plan.installed.marker;
  return {
    version: plan.latest!.version,
    sha256: plan.latest!.sha256,
    previous: plan.installed.exists ? { version: installed?.version ?? plan.current, sha256: installed?.sha256 ?? "" } : null,
    installedAt: now,
    by,
  };
}

/** The release marker content after going back to the previous version. */
export function rollbackMarker(plan: UpdatePlan, by: string, now: string): ReleaseMarker {
  const installed = plan.installed.marker;
  return {
    version: installed?.previous?.version ?? "unknown",
    sha256: installed?.previous?.sha256 ?? "",
    previous: installed ? { version: installed.version, sha256: installed.sha256 } : null,
    installedAt: now,
    by: `${by} --rollback`,
  };
}
