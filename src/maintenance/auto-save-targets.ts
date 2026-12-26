// The profiles automatic saving watches: connected Claude Code and Codex profiles that no gbrain capture hook covers.
// omp and pi save through the extension gbrain-dock installs; Cursor and Antigravity conversations are not saved.

import { join, sep } from "node:path";
import type { AutoSaveStatus } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { makeHarnessCtx } from "../commands/harness.ts";
import { isHarnessConnected, readHarnessChoices } from "../harness/choices.ts";
import { HARNESSES } from "../harness/registry.ts";
import { scanSettings } from "../harness/claude.ts";
import { readAutoSaveState } from "./auto-save-state.ts";
import { discoverBackfillProfiles, type ProfileSource } from "./backfill-profiles.ts";
import { BACKFILL_SOURCES } from "./backfill-sources/index.ts";

const WATCHED_TOOLS = new Set(["claude-code", "codex"]);
/** Hook events through which gbrain's own wiring captures a conversation. */
const CAPTURE_EVENTS = new Set(["Stop", "SessionEnd"]);

function hasCodexCaptureHook(root: string): boolean {
  const read = readJsonObject(join(root, "hooks.json"));
  if (read.state !== "ok") return false;
  const events = (read.value.hooks ?? {}) as Record<string, unknown>;
  return Object.entries(events).some(([event, groups]) => CAPTURE_EVENTS.has(event) && /gbrain[^\s'"]*['"]?\s+hook\s/i.test(JSON.stringify(groups)));
}

/** True when gbrain's own hooks already capture what this profile says: saving it here too would keep it twice. */
export function hasGbrainCaptureHook(profile: Pick<ProfileSource, "tool" | "path">): boolean {
  if (profile.tool === "codex") return hasCodexCaptureHook(profile.path);
  return scanSettings(join(profile.path, "settings.json")).gbrain.some((hook) => CAPTURE_EVENTS.has(hook.event));
}

export async function autoSaveProfiles(ctx: Ctx): Promise<{ watched: ProfileSource[]; withOwnHooks: ProfileSource[] }> {
  const choices = readHarnessChoices(ctx.stateDir);
  const connected = (await discoverBackfillProfiles(ctx)).filter((profile) => WATCHED_TOOLS.has(profile.tool) && isHarnessConnected(ctx.stateDir, { harness: profile.tool as "claude-code" | "codex", root: profile.path }, choices));
  return { watched: connected.filter((profile) => !hasGbrainCaptureHook(profile)), withOwnHooks: connected.filter(hasGbrainCaptureHook) };
}

/** Connected profiles of the tools whose conversations can be saved, whether or not they have a session yet. */
async function connectedProfiles(ctx: Ctx): Promise<{ tool: string; path: string; label: string }[]> {
  const hctx = await makeHarnessCtx(ctx);
  const choices = readHarnessChoices(ctx.stateDir);
  const savable = new Set(BACKFILL_SOURCES.filter((source) => !source.isImportOnly).map((source) => source.harnessId));
  return HARNESSES.filter((harness) => savable.has(harness.id)).flatMap((harness) =>
    harness.detect(hctx).filter((target) => isHarnessConnected(ctx.stateDir, target, choices)).map((target) => ({ tool: harness.id, path: target.root, label: target.label })));
}

/** One failure that the next try mends is never shown. */
const SHOWN_AFTER_MS = 5 * 60_000;

/** Only files of the profiles watched now are tried again, so only those are counted. */
async function failureOf(ctx: Ctx): Promise<AutoSaveStatus["failure"]> {
  const failing = Object.entries(readAutoSaveState(ctx).failing).filter(([, one]) => (one.times ?? 1) >= 2 || ctx.now().getTime() - Date.parse(one.since) >= SHOWN_AFTER_MS);
  const folders = failing.length ? (await autoSaveProfiles(ctx)).watched.map((profile) => profile.sessionsDir + sep) : [];
  const all = failing.filter(([path]) => folders.some((folder) => path.startsWith(folder))).map(([, one]) => one);
  if (!all.length) return null;
  return { count: all.length, since: all.map((one) => one.since).sort()[0]!, reason: all[all.length - 1]!.reason, folder: all[all.length - 1]!.folder ?? null };
}

export async function autoSaveStatus(ctx: Ctx): Promise<AutoSaveStatus> {
  const connected = await connectedProfiles(ctx);
  const watched = connected.filter((profile) => WATCHED_TOOLS.has(profile.tool));
  const hasOwnHook = (profile: { tool: string; path: string }) => hasGbrainCaptureHook(profile as Pick<ProfileSource, "tool" | "path">);
  return {
    isOn: ctx.config.capture.sessions && ctx.config.capture.autoSave,
    lastSavedAt: readAutoSaveState(ctx).lastSavedAt,
    failure: await failureOf(ctx),
    hasConnectedTool: connected.length > 0,
    tools: watched.filter((profile) => !hasOwnHook(profile)).map((profile) => profile.label),
    toolsWithOwnHooks: watched.filter(hasOwnHook).map((profile) => profile.label),
  };
}
