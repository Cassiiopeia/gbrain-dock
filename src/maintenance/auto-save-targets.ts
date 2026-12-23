// The profiles automatic saving watches: connected Claude Code and Codex profiles that no gbrain capture hook covers.
// omp and pi save through the extension gbrain-dock installs; Cursor conversations are not saved.

import { join } from "node:path";
import type { AutoSaveStatus } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { isHarnessConnected, readHarnessChoices } from "../harness/choices.ts";
import { scanSettings } from "../harness/claude.ts";
import { readAutoSaveState } from "./auto-save-state.ts";
import { discoverBackfillProfiles, type ProfileSource } from "./backfill-profiles.ts";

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

export async function autoSaveStatus(ctx: Ctx): Promise<AutoSaveStatus> {
  const { watched, withOwnHooks } = await autoSaveProfiles(ctx);
  return {
    isOn: ctx.config.capture.sessions && ctx.config.capture.autoSave,
    lastSavedAt: readAutoSaveState(ctx).lastSavedAt,
    tools: watched.map((profile) => profile.label),
    toolsWithOwnHooks: withOwnHooks.map((profile) => profile.label),
  };
}
