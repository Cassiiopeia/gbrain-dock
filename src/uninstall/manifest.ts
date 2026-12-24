// What gbrain-dock created on this PC: the list the uninstall deletes from, and nothing else.
// Recorded where proof is otherwise lost (the brain folder gbrain init made), rebuilt from facts for the rest;
// a thing without proof is never listed.

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { customBrainHome } from "../onboarding/dock-brain-home.ts";
import { listAsideFolders } from "../database/aside-folder.ts";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { launchAgentPath } from "../core/autostart.ts";
import { bunPathRecordPath } from "../core/bun-path.ts";
import { gbrainInstallMarkerPath, readFirstInstalledAt } from "../core/gbrain-install-record.ts";
import { isOllamaOwnedByDock } from "../core/ollama-install.ts";
import { hostPlatform, macBundlePaths } from "../core/platform.ts";
import { installLayout } from "../core/update.ts";
import { readShellPathRecord } from "../core/shell-path.ts";
import { MARKS_COPY_NAME } from "../database/move-back-journal.ts";
import { listReceipts } from "../harness/receipts.ts";
import { macPreviousApp } from "../core/mac-update.ts";
import { dirname } from "node:path";

export type ManifestKind = "app" | "program-folder" | "state-folder" | "autostart" | "brain-folder" | "ollama" | "bun-path" | "shell-path" | "tool-connections"
  /** A folder moving back set aside, holding a brain Dock made */
  | "set-aside-brain"
  /** The person's own brain, or a folder holding it: never Dock's, whatever the dates say */
  | "own-brain";

export interface ManifestItem {
  kind: ManifestKind;
  /** Path of the folder or file; for tool-connections the number of receipts. */
  ref: string;
  /** recorded: written when gbrain-dock created it. reconstructed: proven from facts at uninstall time. */
  origin: "recorded" | "reconstructed";
  recordedAt: string | null;
}

interface ManifestFile {
  schema: 1;
  items: { kind: ManifestKind; ref: string; recordedAt: string }[];
}

export function installManifestPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "install-manifest.json");
}

function readRecordedItems(ctx: Pick<Ctx, "stateDir">): ManifestFile["items"] {
  const read = readJsonObject(installManifestPath(ctx));
  const items = read.state === "ok" && Array.isArray(read.value.items) ? read.value.items : [];
  return items.filter((item): item is ManifestFile["items"][number] => !!item && typeof item.kind === "string" && typeof item.ref === "string");
}

/** Writes down that gbrain-dock created `ref` now; the same kind and path is kept once. */
export function recordCreated(ctx: Pick<Ctx, "stateDir" | "now">, kind: ManifestKind, ref: string): void {
  const items = readRecordedItems(ctx);
  if (items.some((item) => item.kind === kind && item.ref === ref)) return;
  writeJsonAtomic(installManifestPath(ctx), { schema: 1, items: [...items, { kind, ref, recordedAt: ctx.now().toISOString() }] } satisfies ManifestFile);
}

/** null: Dock did not install gbrain here, so dates prove nothing. */
function isBornAfterDockInstall(ctx: Ctx, folder: string): boolean | null {
  const record = readJsonObject(gbrainInstallMarkerPath(ctx));
  if (record.state !== "ok" || record.value.source !== "dock-install") return null;
  const firstInstalledAt = Date.parse(readFirstInstalledAt(ctx) ?? "");
  try {
    return Number.isFinite(firstInstalledAt) && statSync(folder).birthtimeMs >= firstInstalledAt - 60_000;
  } catch {
    return false;
  }
}

type Recorded = ManifestFile["items"];
const isRecorded = (recorded: Recorded, kind: ManifestKind, ref: string) => recorded.some((item) => item.kind === kind && item.ref === ref);

/** Whether this brain started as the person's own: moving back makes a new folder, its history does not change. */
function isPersonsBrain(ctx: Ctx, brainDir: string, recorded: Recorded): boolean {
  if (isRecorded(recorded, "own-brain", brainDir)) return true;
  // Folders set aside before this was recorded: one older than Dock's first install settles it
  return listAsideFolders(brainDir).some(({ path }) => isRecorded(recorded, "own-brain", path) || (!isRecorded(recorded, "set-aside-brain", path) && isBornAfterDockInstall(ctx, path) === false));
}

/** The brain folder is gbrain-dock's when it was recorded, a copy or separate brain was made for it, or it appeared after gbrain-dock first installed gbrain. */
export function isBrainMadeByDock(ctx: Ctx, brainDir: string, recorded: Recorded = readRecordedItems(ctx)): boolean {
  // Before the record: earlier releases froze a brain at such a path as Dock's
  if (customBrainHome(ctx) === "person" || isPersonsBrain(ctx, brainDir, recorded)) return false;
  if (isRecorded(recorded, "brain-folder", brainDir) || customBrainHome(ctx) === "dock") return true;
  // A folder older than the first install gbrain-dock ran is the user's
  return isBornAfterDockInstall(ctx, brainDir) === true;
}

/** Folders recorded as holding a brain the person made themselves. */
export const recordedOwnBrains = (ctx: Pick<Ctx, "stateDir">): string[] => readRecordedItems(ctx).filter((item) => item.kind === "own-brain").map((item) => item.ref);

/** Written when moving back renames the brain folder: whose brain the folder holds. */
export function recordSetAside(ctx: Pick<Ctx, "stateDir" | "now">, brainDir: string, asideDir: string, isDocksBrain: boolean): void {
  if (isDocksBrain) return recordCreated(ctx, "set-aside-brain", asideDir);
  recordCreated(ctx, "own-brain", asideDir);
  recordCreated(ctx, "own-brain", brainDir);
}

/** A set-aside folder Dock may delete: recorded at the move, or an older one with Dock's marks copy and a brain proven Dock's. */
export function isSetAsideMadeByDock(ctx: Ctx, brainDir: string, asideDir: string): boolean {
  if (customBrainHome(ctx) === "person") return false;
  const recorded = readRecordedItems(ctx);
  if (isRecorded(recorded, "set-aside-brain", asideDir)) return true;
  if (isPersonsBrain(ctx, brainDir, recorded) || !existsSync(join(asideDir, MARKS_COPY_NAME))) return false;
  return customBrainHome(ctx) === "dock" || isRecorded(recorded, "brain-folder", brainDir) || isBornAfterDockInstall(ctx, asideDir) === true;
}

export interface ManifestFacts {
  /** Autostart entry exists (LaunchAgent file, or a Run value on Windows read by the caller). */
  isAutostartRegistered?: boolean;
  exists?: (path: string) => boolean;
}

/** An isolated (--home) run touches only what lies in its home: /Applications and paths set elsewhere are the real user's. */
export function isOwnTarget(ctx: Pick<Ctx, "isolated" | "home">, path: string): boolean {
  return !ctx.isolated || hostPlatform.contains(ctx.home, path);
}

/** Everything gbrain-dock created on this PC, each item with its proof. */
export function readInstallManifest(ctx: Ctx, facts: ManifestFacts = {}): ManifestItem[] {
  const exists = facts.exists ?? existsSync;
  const recorded = readRecordedItems(ctx);
  const items: ManifestItem[] = [];
  const add = (kind: ManifestKind, ref: string) => {
    // tool-connections carries a count, not a path
    if (kind !== "tool-connections" && !isOwnTarget(ctx, ref)) return;
    const proof = recorded.find((item) => item.kind === kind && item.ref === ref);
    items.push({ kind, ref, origin: proof ? "recorded" : "reconstructed", recordedAt: proof?.recordedAt ?? null });
  };
  const layout = installLayout(ctx);
  // Named by gbrain-dock itself (bundle, program folder, state folder, login entry): only gbrain-dock makes them
  for (const bundle of hostPlatform.isMac ? macBundlePaths(ctx.home) : [layout.exe]) if (exists(bundle)) add("app", bundle);
  // The previous app an update kept for "go back" sits in a hidden folder next to the app
  if (hostPlatform.isMac) for (const bundle of macBundlePaths(ctx.home)) if (exists(macPreviousApp(bundle))) add("app", dirname(macPreviousApp(bundle)));
  if (exists(layout.dir)) add("program-folder", layout.dir);
  if (exists(ctx.stateDir)) add("state-folder", ctx.stateDir);
  if (facts.isAutostartRegistered ?? (hostPlatform.isMac && exists(launchAgentPath(ctx)))) add("autostart", hostPlatform.isMac ? launchAgentPath(ctx) : "run-key");
  if (exists(bunPathRecordPath(ctx))) add("bun-path", bunPathRecordPath(ctx));
  // The marked block in the shell file, listed only while it is still there
  const shellPath = readShellPathRecord(ctx);
  if (shellPath && isOwnTarget(ctx, shellPath.file)) items.push({ kind: "shell-path", ref: shellPath.file, origin: "recorded", recordedAt: shellPath.at });
  const brainDir = join(ctx.gbrainHome, ".gbrain");
  if (exists(brainDir) && isBrainMadeByDock(ctx, brainDir, recorded)) add("brain-folder", brainDir);
  if (isOllamaOwnedByDock(ctx)) add("ollama", hostPlatform.ollamaDir(ctx));
  const receiptCount = listReceipts(ctx.stateDir).length;
  if (receiptCount > 0) add("tool-connections", String(receiptCount));
  return items;
}

/** Kinds worth freezing at the first start: their proof can disappear later (a record, a folder date). Connection records and the bun PATH entry have records of their own. */
const FROZEN_KINDS: readonly ManifestKind[] = ["app", "program-folder", "state-folder", "autostart", "brain-folder", "ollama"];

/** At a start: writes down what is proven now, with the time it was first seen. Never fails a start (the uninstall rebuilds the list). */
export function recordCurrentFacts(ctx: Ctx, facts: ManifestFacts = {}): void {
  try {
    for (const item of readInstallManifest(ctx, facts)) if (item.origin === "reconstructed" && FROZEN_KINDS.includes(item.kind)) recordCreated(ctx, item.kind, item.ref);
  } catch {
    // Nothing to do: the list is rebuilt from facts when it is needed
  }
}
