// What gbrain-dock created on this PC: the list the uninstall deletes from, and nothing else.
// Recorded where proof is otherwise lost (the brain folder gbrain init made), rebuilt from facts for the rest;
// a thing without proof is never listed.

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { launchAgentPath } from "../core/autostart.ts";
import { bunPathRecordPath } from "../core/bun-path.ts";
import { gbrainInstallMarkerPath, readFirstInstalledAt } from "../core/gbrain-install-record.ts";
import { isOllamaOwnedByDock } from "../core/ollama-install.ts";
import { hostPlatform, macBundlePaths } from "../core/platform.ts";
import { installLayout } from "../core/update.ts";
import { readShellPathRecord } from "../core/shell-path.ts";
import { listReceipts } from "../harness/receipts.ts";

export type ManifestKind = "app" | "program-folder" | "state-folder" | "autostart" | "brain-folder" | "ollama" | "bun-path" | "shell-path" | "tool-connections";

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

/** The brain folder is gbrain-dock's when it was recorded, a copy or separate brain was made for it, or it appeared after gbrain-dock first installed gbrain. */
function isBrainMadeByDock(ctx: Ctx, brainDir: string, recorded: ManifestFile["items"]): boolean {
  if (recorded.some((item) => item.kind === "brain-folder" && item.ref === brainDir)) return true;
  if (ctx.config.paths.gbrainHome) return true;
  const record = readJsonObject(gbrainInstallMarkerPath(ctx));
  if (record.state !== "ok" || record.value.source !== "dock-install") return false;
  // A folder older than the first install gbrain-dock ran is the user's
  const firstInstalledAt = Date.parse(readFirstInstalledAt(ctx) ?? "");
  try {
    return Number.isFinite(firstInstalledAt) && statSync(brainDir).birthtimeMs >= firstInstalledAt - 60_000;
  } catch {
    return false;
  }
}

export interface ManifestFacts {
  /** Autostart entry exists (LaunchAgent file, or a Run value on Windows read by the caller). */
  isAutostartRegistered?: boolean;
  exists?: (path: string) => boolean;
}

/** Everything gbrain-dock created on this PC, each item with its proof. */
export function readInstallManifest(ctx: Ctx, facts: ManifestFacts = {}): ManifestItem[] {
  const exists = facts.exists ?? existsSync;
  const recorded = readRecordedItems(ctx);
  const items: ManifestItem[] = [];
  const add = (kind: ManifestKind, ref: string) => {
    const proof = recorded.find((item) => item.kind === kind && item.ref === ref);
    items.push({ kind, ref, origin: proof ? "recorded" : "reconstructed", recordedAt: proof?.recordedAt ?? null });
  };
  const layout = installLayout(ctx);
  // Named by gbrain-dock itself (bundle, program folder, state folder, login entry): only gbrain-dock makes them
  for (const bundle of hostPlatform.isMac ? macBundlePaths(ctx.home) : [layout.exe]) if (exists(bundle)) add("app", bundle);
  if (exists(layout.dir)) add("program-folder", layout.dir);
  if (exists(ctx.stateDir)) add("state-folder", ctx.stateDir);
  if (facts.isAutostartRegistered ?? (hostPlatform.isMac && exists(launchAgentPath(ctx)))) add("autostart", hostPlatform.isMac ? launchAgentPath(ctx) : "run-key");
  if (exists(bunPathRecordPath(ctx))) add("bun-path", bunPathRecordPath(ctx));
  // The marked block in the shell file, listed only while it is still there
  const shellPath = readShellPathRecord(ctx);
  if (shellPath) items.push({ kind: "shell-path", ref: shellPath.file, origin: "recorded", recordedAt: shellPath.at });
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
