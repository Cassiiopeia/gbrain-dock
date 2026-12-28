// gbrain follows its GitHub releases unmodified: this module checks the installed gbrain against a ref on GitHub
// (the stable tag or a pinned tag/commit), backs up the brain and the bun global package folder, installs a ref with
// `bun add -g`, runs gbrain's own migrations and restores a backup. The queue job that strings these together with
// the server restart and the verification lives in serve/gbrain-updater.ts.
// Installed-build identity is in gbrain-build.ts, backups in gbrain-backup.ts, bun add and migrations in gbrain-install.ts.
// Files: <stateDir>/gbrain-update.json (check and last result), <stateDir>/gbrain-version.json (what gbrain-dock installed),
// <stateDir>/backups/gbrain-<stamp>/ { manifest.json, package/ (bun's install/global folder), brain/ (.gbrain copy) }.

import { m } from "./i18n.ts";
import { isBrainWrittenSince } from "./brain-written-since.ts";
import { PRODUCT_NAME } from "./product.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DockError } from "./contract.ts";
import { tlsFetch, type FetchFn } from "./download.ts";
import { prepareGbrainSource, readGbrainSource } from "./gbrain-source.ts";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import { compareGbrainVersions, isSameBuild, isSameCommit, readInstalledGbrain, type GbrainBuild } from "./gbrain-build.ts";
import { brainDir, inspectBrain } from "./brain.ts";
import { findRollbackTarget, isBrainBackupPath, listBackups, type GbrainBackup } from "./gbrain-backup.ts";
import { discardCopy, restoreBackup } from "./gbrain-restore.ts";
import type { FetchLike } from "../serve/probes.ts";
import { withTlsFallback } from "./tls.ts";
import type { LinkedBrainProblem } from "./linked-brain.ts";
import { gbrainUpdateMarkerPath, MARKER_FORMAT, clearInProgressMarker, keepMarkerWaiting, waitingFields } from "./gbrain-update-marker.ts";
import type { Why } from "./reason-codes.ts";

export * from "./gbrain-build.ts";
export * from "./gbrain-backup.ts";
export * from "./gbrain-restore.ts";
export * from "./gbrain-install.ts";
export * from "./gbrain-update-marker.ts";

export const STABLE_CHANNEL = "stable";
/** After an update that could not start (nothing changed) or was rolled back (old version restored), the automatic check tries the same build again this many hours later. */
export const RETRY_AFTER_FAILED_UPDATE_HOURS = 24;
export const DEFAULT_GBRAIN_REPO = "garrytan/gbrain";

export interface LatestGbrain extends GbrainBuild {
  ref: string;
}

/** updated; rolled_back: a step failed and the backup was restored; aborted: nothing was changed; failed: the restore failed too; rollback_done: a manual rollback finished. */
export type UpdateResultState = "updated" | "rolled_back" | "aborted" | "failed" | "rollback_done";

export interface GbrainUpdateResult {
  action: "update" | "rollback";
  state: UpdateResultState;
  from: GbrainBuild | null;
  to: GbrainBuild | null;
  at: string;
  error: string | null;
  /** Step log: "backup ok", "install ok", ... */
  steps: string[];
  /** Milliseconds the gbrain server was stopped for this job (stop > job > start > healthy); absent when it was never stopped. */
  serverDownMs?: number | null;
  /** The phase that failed (install, migrate, start, verify, harness), set when a failed update was rolled back. */
  failedPhase?: string | null;
  /** Set when the update stopped because the PostgreSQL database could not be backed up; reason as in BackupRefusal, null otherwise. */
  databaseBackup?: { reason: string | null; values: Record<string, string | number> };
  /** Where the brain an automatic recovery replaced is kept; nothing deletes it. */
  replacedBrainDir?: string | null;
  /** A program holds files the recovery has to move: the server stays off and the next start tries again. */
  isWaitingForHolder?: boolean;
  /** The linked brain cannot be replaced yet: the server stays off and the next start tries again. */
  linkedBrainProblem?: LinkedBrainProblem;
  /** The brain was used after an interrupted job of an earlier version: nothing was restored, the person decides. */
  isRestoreChoiceNeeded?: boolean;
  /** A failed or cut update left the PostgreSQL database as the new version made it; this backup holds it from before. */
  unrestoredDatabaseBackup?: string | null;
}

export interface GbrainUpdateState {
  channel: string;
  autoUpdate: boolean;
  current: (GbrainBuild & { ref: string | null }) | null;
  latest: LatestGbrain | null;
  /** True when the check found a build to install for the channel. */
  updateAvailable: boolean;
  lastCheckAt: string | null;
  lastCheckError: string | null;
  lastResult: GbrainUpdateResult | null;
  /** The build a rollback would return to (newest kept backup; its brain copy is from createdAt), or null. */
  rollbackTo: (GbrainBuild & { createdAt: string }) | null;
  /** The brain could not be put back (or is gone while a backup has it): rolling back is what to do next. */
  isRestoreNeeded: boolean;
  /** Why the automatic check will not install the available build (it failed before, or the user rolled back from it). */
  autoHold: string | null;
  /** `autoHold` as a screen says it; absent for a reason that is worded already. */
  autoHoldSaid?: string | null;
  /** `autoHold` as a code the screen says. */
  autoHoldWhy?: Why | null;
  /** Why the available build is not installed yet (the quiet-time gate); set by serve's status, null when it is not waiting for it. */
  deferred?: string | null;
  /** The gbrain is the user's own, kept as is: no Update, auto update or rollback from gbrain-dock; set by serve's status. */
  isUpdateBlocked?: boolean;
  /** Hours between the automatic checks (gbrain.checkIntervalHours); set by serve's status. */
  checkIntervalHours?: number;
  /** When the automatic check looks again: the last check plus the interval; null when auto update is off or nothing was checked yet. */
  nextCheckAt?: string | null;
  /** Set while an update or rollback job is queued or running. */
  inProgress: { action: "update" | "rollback"; phase: string; startedAt: string } | null;
}

export function gbrainUpdateStatePath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "gbrain-update.json");
}

/** owner/repo of a `github:owner/repo#ref` spec; the upstream repo otherwise. */
export function repoOf(pinnedRef: string): string {
  const match = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:#.*)?$/.exec(pinnedRef.trim());
  return match ? match[1] : DEFAULT_GBRAIN_REPO;
}

export function installSpec(repo: string, ref: string): string {
  return `github:${repo}#${ref}`;
}

async function getWithTimeout(fetchImpl: FetchLike, url: string, headers: Record<string, string>, timeoutMs: number): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { headers, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** The commit a ref names (GitHub API) and the version in that commit's package.json (raw.githubusercontent.com). */
export async function fetchLatestGbrain(repo: string, ref: string, opts: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<LatestGbrain> {
  const fetchImpl = opts.fetch ?? withTlsFallback(fetch);
  const timeoutMs = opts.timeoutMs ?? 15_000;
  let commit: string | null = null;
  let apiError: string | null = null;
  try {
    const res = await getWithTimeout(fetchImpl, `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`, { accept: "application/vnd.github+json", "user-agent": PRODUCT_NAME }, timeoutMs);
    if (res.ok) {
      const body = (await res.json()) as { sha?: unknown };
      if (typeof body.sha === "string" && /^[0-9a-f]{40}$/i.test(body.sha)) commit = body.sha.toLowerCase();
      else apiError = "the GitHub API answer has no commit sha";
    } else apiError = `GitHub API HTTP ${res.status}`;
  } catch (e) {
    // The API may be rate limited or blocked; the raw package.json at the ref still gives the version.
    apiError = `GitHub API: ${errorMessage(e)}`;
  }
  let version: string | null = null;
  try {
    const res = await getWithTimeout(fetchImpl, `https://raw.githubusercontent.com/${repo}/${commit ?? encodeURIComponent(ref)}/package.json`, { "user-agent": PRODUCT_NAME }, timeoutMs);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const pkg = (await res.json()) as { version?: unknown };
    if (typeof pkg.version === "string" && pkg.version.trim()) version = pkg.version.trim();
  } catch (e) {
    // Both lookups failed: nothing is known about the ref.
    if (!commit) throw new DockError("gbrain_check_failed", m("update.error.gbrainRead", { ref: `${repo}#${ref}`, error: `${apiError ?? "no commit"}; package.json: ${errorMessage(e)}` }));
  }
  if (!commit && !version) throw new DockError("gbrain_check_failed", m("update.error.gbrainRead", { ref: `${repo}#${ref}`, error: apiError ?? "no answer" }));
  return { ref, commit, version };
}

/** The build the channel names now: read from gbrain.installSource when one is set, else asked of GitHub. */
export async function latestGbrain(ctx: Ctx, fetchImpl?: FetchLike): Promise<LatestGbrain> {
  const channel = ctx.config.gbrain.channel;
  if (ctx.config.gbrain.installSource) return { ref: channel, commit: null, version: (await readGbrainSource(ctx, { fetch: fetchImpl as FetchFn | undefined })).version };
  // GitHub through the same TLS settings as every other download (config.paths.caFile, update.verifyTls).
  return fetchLatestGbrain(repoOf(ctx.config.gbrain.pinnedRef), channel, { fetch: fetchImpl ?? (await tlsFetch(ctx)) });
}

/** latestGbrain plus what `bun add -g` installs for it (a source archive is downloaded and prepared here). */
export async function gbrainTarget(ctx: Ctx, fetchImpl?: FetchLike): Promise<{ latest: LatestGbrain; spec: string }> {
  if (ctx.config.gbrain.installSource) {
    const prepared = await prepareGbrainSource(ctx, { fetch: fetchImpl as FetchFn | undefined });
    return { latest: { ref: ctx.config.gbrain.channel, commit: null, version: prepared.version }, spec: prepared.spec };
  }
  const latest = await latestGbrain(ctx, fetchImpl);
  return { latest, spec: installSpec(repoOf(ctx.config.gbrain.pinnedRef), latest.commit ?? latest.ref) };
}

/**
 * Whether `latest` should be installed over `installed` on `channel`.
 * stable: only a newer version (never a downgrade). A pinned ref: any build other than the installed one.
 */
export function isUpdateWanted(channel: string, installed: GbrainBuild | null, latest: LatestGbrain | null): boolean {
  if (!installed || !latest) return false;
  if (channel === STABLE_CHANNEL) {
    if (!installed.version || !latest.version) return !!installed.commit && !!latest.commit && !isSameCommit(installed.commit, latest.commit);
    try {
      return compareGbrainVersions(latest.version, installed.version) > 0;
    } catch {
      // A version that is not numeric: fall back to "different build".
      return latest.version !== installed.version;
    }
  }
  return !isSameBuild(installed, latest);
}

export function readUpdateState(ctx: Ctx): GbrainUpdateState {
  const read = readJsonObject(gbrainUpdateStatePath(ctx));
  const saved = read.state === "ok" ? (read.value as unknown as Partial<GbrainUpdateState>) : {};
  const target = findRollbackTarget(listBackups(ctx));
  const current = readInstalledGbrain(ctx);
  // Offered only when the package comes with the backup or is installed already.
  const rollback = target && (current || existsSync(join(target.dir, "package"))) ? target.manifest : null;
  const lastResult = saved.lastResult ?? null;
  return {
    channel: ctx.config.gbrain.channel,
    autoUpdate: ctx.config.gbrain.autoUpdate,
    current,
    latest: saved.latest ?? null,
    updateAvailable: false,
    lastCheckAt: saved.lastCheckAt ?? null,
    lastCheckError: saved.lastCheckError ?? null,
    lastResult,
    isRestoreNeeded: isRestoreBroken(lastResult) || (!!rollback && !!lastResult && !inspectBrain(ctx).initialized),
    autoHold: null,
    rollbackTo: rollback ? { version: rollback.build.version, commit: rollback.build.commit, createdAt: rollback.createdAt } : null,
    inProgress: null,
  };
}

/** A failed update or rollback whose restore failed too. */
export const isRestoreBroken = (result: GbrainUpdateResult | null): boolean => result?.state === "failed" && result.steps.some((step) => step.startsWith("restore failed"));

/** Why an automatic run leaves `latest` alone: restore failed (any build), it could not start or was rolled back a moment ago, or a manual rollback left it. Manual apply still works. */
export function autoHoldReason(lastResult: GbrainUpdateResult | null, latest: GbrainBuild | null, now: Date = new Date()): string | null {
  if (!lastResult || !latest) return null;
  // The engine could not be put back: installing any build on top of it could make it worse.
  if (isRestoreBroken(lastResult)) return "the last update could not be undone; automatic updates are paused";
  // Another update would prune or replace what the person still has to choose between
  if (lastResult.isRestoreChoiceNeeded) return "an interrupted update is waiting for your choice";
  // Could not start (nothing changed) or was rolled back (old version restored): the same build is tried again after a day, not never
  if (lastResult.action === "update" && (lastResult.state === "aborted" || lastResult.state === "rolled_back") && isSameBuild(lastResult.to, latest)) {
    const retryAt = new Date(Date.parse(lastResult.at) + RETRY_AFTER_FAILED_UPDATE_HOURS * 3_600_000);
    const outcome = lastResult.databaseBackup ? "was skipped because the database could not be backed up" : lastResult.state === "aborted" ? "could not start and nothing was changed" : "failed and the previous version was put back";
    return retryAt > now ? `the update to ${latest.version ?? latest.commit} ${outcome}; trying again after ${retryAt.toISOString()}` : null;
  }
  if (lastResult.action === "update" && lastResult.state !== "updated" && isSameBuild(lastResult.to, latest)) {
    return `the update to ${latest.version ?? latest.commit} ended ${lastResult.state}; not retried automatically`;
  }
  if (lastResult.action === "rollback" && lastResult.state === "rollback_done" && isSameBuild(lastResult.from, latest)) {
    return `rolled back from ${latest.version ?? latest.commit}; not reinstalled automatically`;
  }
  return null;
}

/** The sentence of `autoHoldReason` in the screen's language, for the same cases in the same order. */
export function autoHoldSaid(lastResult: GbrainUpdateResult | null, latest: GbrainBuild | null, now: Date = new Date()): string | null {
  const reason = autoHoldReason(lastResult, latest, now);
  if (!reason || !lastResult || !latest) return reason;
  const version = latest.version ?? latest.commit;
  if (isRestoreBroken(lastResult)) return m("shown.hold.restoreBroken");
  if (lastResult.isRestoreChoiceNeeded) return m("shown.hold.choiceNeeded");
  if (lastResult.action === "rollback") return m("shown.hold.rolledBackByHand", { version });
  return m("shown.hold.updateFailed", { version });
}

/** The code of `autoHoldReason`, for the same cases in the same order. */
export function autoHoldWhy(lastResult: GbrainUpdateResult | null, latest: GbrainBuild | null, now: Date = new Date()): Why | null {
  if (!autoHoldReason(lastResult, latest, now) || !lastResult || !latest) return null;
  const values = { version: String(latest.version ?? latest.commit) };
  if (isRestoreBroken(lastResult)) return { code: "restoreBroken" };
  if (lastResult.isRestoreChoiceNeeded) return { code: "choiceNeeded" };
  if (lastResult.action === "rollback") return { code: "rolledBackByHand", values };
  return { code: "updateFailed", values };
}

/** A gbrain the user installed first: the reason it is not replaced by itself. */
export function userInstallHold(): Pick<GbrainUpdateState, "autoHold" | "autoHoldSaid" | "autoHoldWhy"> {
  const autoHold = "this gbrain was not installed by gbrain-dock, so it is not replaced automatically; press Update to let gbrain-dock manage it";
  return { autoHold, autoHoldSaid: m("shown.hold.userInstall"), autoHoldWhy: { code: "userInstall" } };
}

/** The brain is in a database other devices may use: the reason it is not updated by itself. */
export function sharedDatabaseHold(): Pick<GbrainUpdateState, "autoHold" | "autoHoldSaid" | "autoHoldWhy"> {
  const autoHold = "the brain is in a PostgreSQL database that other devices may use, and an update changes it for all of them; press Update to do it";
  return { autoHold, autoHoldSaid: m("shown.hold.sharedDatabase"), autoHoldWhy: { code: "sharedDatabase" } };
}

/** The state with updateAvailable and autoHold recomputed against what is installed now. */
export function withAvailability(state: GbrainUpdateState, now: Date = new Date()): GbrainUpdateState {
  const latestForChannel = state.latest && state.latest.ref === state.channel ? state.latest : null;
  const updateAvailable = isUpdateWanted(state.channel, state.current, latestForChannel);
  const autoHold = updateAvailable ? autoHoldReason(state.lastResult, latestForChannel, now) : null;
  return { ...state, updateAvailable, autoHold, autoHoldSaid: autoHold ? autoHoldSaid(state.lastResult, latestForChannel, now) : null, autoHoldWhy: autoHold ? autoHoldWhy(state.lastResult, latestForChannel, now) : null };
}

export function writeUpdateState(ctx: Ctx, patch: Partial<Pick<GbrainUpdateState, "latest" | "lastCheckAt" | "lastCheckError" | "lastResult">>): void {
  const read = readJsonObject(gbrainUpdateStatePath(ctx));
  const saved = read.state === "ok" ? read.value : {};
  const installed = readInstalledGbrain(ctx);
  writeJsonAtomic(gbrainUpdateStatePath(ctx), { ...saved, ...patch, current: installed ? { version: installed.version, commit: installed.commit } : null });
}

/** The person restored a backup instead: the waiting journal goes, and with it the result that asks for that recovery. */
export function giveUpUpdateRecovery(ctx: Ctx): void {
  clearInProgressMarker(ctx);
  writeUpdateState(ctx, { lastResult: null });
}

/** Ask GitHub for the channel's build; records the answer (or the error) in gbrain-update.json. */
export async function checkGbrainUpdate(ctx: Ctx, opts: { fetch?: FetchLike } = {}): Promise<GbrainUpdateState> {
  const at = ctx.now().toISOString();
  try {
    const latest = await latestGbrain(ctx, opts.fetch);
    writeUpdateState(ctx, { latest, lastCheckAt: at, lastCheckError: null });
  } catch (e) {
    // Offline or rate limited: keep the previous answer and report the error; the next interval retries.
    writeUpdateState(ctx, { lastCheckAt: at, lastCheckError: errorMessage(e) });
  }
  return withAvailability(readUpdateState(ctx), ctx.now());
}

/**
 * At supervisor start, under the serve lock (no other job of this home can be running, whatever has the marker's pid now): an update or rollback that was cut off (gbrain-dock killed, power loss)
 * leaves the marker; its backup holds the state from before the job, so it is put back. A program holding a file keeps the
 * marker for the next start. Returns what happened.
 */
export async function recoverInterruptedUpdate(ctx: Ctx): Promise<string | null> {
  const read = readJsonObject(gbrainUpdateMarkerPath(ctx));
  if (read.state === "missing") return null;
  const marker = read.state === "ok" ? (read.value as { backupDir?: string; action?: string; format?: number; at?: string; databaseBackupName?: string }) : {};
  const backup = listBackups(ctx).find((b) => b.dir === marker.backupDir);
  if (!backup) clearInProgressMarker(ctx);
  if (!backup) return `an interrupted gbrain ${marker.action ?? "update"} left no backup to restore`;
  const action = marker.action === "rollback" ? "rollback" : "update";
  // Left by an earlier version and the brain was used since: restoring now would put old pages over new ones
  if (marker.format !== MARKER_FORMAT && isBrainWrittenSince(ctx, Date.parse(marker.at ?? ""))) {
    writeUpdateState(ctx, {
      lastResult: { action, state: "aborted", from: null, to: null, at: ctx.now().toISOString(), error: m("update.error.notUndone", { at: marker.at ?? "?", dir: backup.dir }), steps: [], isRestoreChoiceNeeded: true, unrestoredDatabaseBackup: marker.databaseBackupName },
    });
    clearInProgressMarker(ctx);
    return `an interrupted ${action} was not undone: the brain changed since; backup kept at ${backup.dir}`;
  }
  let rebind: string | null;
  let replacedBrainDir: string | null = null;
  try {
    rebind = await restoreBackup(ctx, backup, { onReplacedBrainKept: (path) => (replacedBrainDir = path) });
  } catch (e) {
    // Recorded, so the screen says it and offers the rollback; the backup stays.
    const held = await keepMarkerWaiting(ctx, backup, e);
    if (held === null) clearInProgressMarker(ctx);
    writeUpdateState(ctx, {
      lastResult: { action, state: "failed", ...waitingFields(ctx), from: null, to: null, at: ctx.now().toISOString(), error: `${m("update.error.restoreFailed", { dir: backup.dir, error: errorMessage(e) })}${held ?? ""}`, steps: [`restore failed: ${errorMessage(e)}`] },
    });
    throw e;
  }
  // Only now: a second cut during the restore leaves the marker, and the next start restores again
  clearInProgressMarker(ctx);
  // The backup and the replaced brain both stay: nothing tells which one the person wants
  writeUpdateState(ctx, {
    lastResult: { action, state: "rolled_back", replacedBrainDir, unrestoredDatabaseBackup: marker.databaseBackupName, from: null, to: null, at: ctx.now().toISOString(), error: m("update.error.restoredAtStart"), steps: [`restored ${backup.manifest.build.version ?? "previous"} from ${backup.dir}${rebind ? ` (${rebind})` : ""}`] },
  });
  return `restored gbrain ${backup.manifest.build.version ?? ""} from ${backup.dir} after an interrupted ${marker.action ?? "update"}`;
}

/** The state with the automatic-check schedule and the reason an available build is deferred (the quiet-time gate). */
export function scheduleOf(ctx: Pick<Ctx, "config">, state: Omit<GbrainUpdateState, "inProgress">, deferReason: string | null): Omit<GbrainUpdateState, "inProgress"> {
  const hours = ctx.config.gbrain.checkIntervalHours;
  const last = state.lastCheckAt ? Date.parse(state.lastCheckAt) : NaN;
  const nextCheckAt = state.autoUpdate && Number.isFinite(last) ? new Date(last + hours * 3_600_000).toISOString() : null;
  return { ...state, checkIntervalHours: hours, nextCheckAt, deferred: state.updateAvailable ? deferReason : null };
}
