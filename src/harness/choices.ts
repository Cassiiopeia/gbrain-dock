// The user's per-profile harness choices and the profiles gbrain-dock has already seen, in <stateDir>/harness-choices.json.
// Automatic paths (install flow, repair, serve start, restore) write only where isHarnessConnected(); a profile the
// user turned off is never reconnected without the user turning it on again.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { readReceipt } from "./receipts.ts";
import { HARNESSES } from "./registry.ts";
import type { Finding, HarnessCtx, HarnessModule, Target } from "./types.ts";

export interface HarnessChoice {
  enabled: boolean;
  /** When the user made the choice (ISO time). */
  at: string;
}

export interface HarnessChoices {
  schema: 1;
  /** Keyed by choiceKey(); only profiles the user turned on or off. */
  choices: Record<string, HarnessChoice>;
  /** Every profile gbrain-dock has reported, with when it was first seen. */
  seen: Record<string, string>;
}

export interface ConnectableTarget {
  module: HarnessModule;
  target: Target;
  /** True when gbrain-dock has never seen this profile before. */
  isNew: boolean;
}

type TargetRef = Pick<Target, "harness" | "root">;

export function harnessChoicesPath(stateDir: string): string {
  return join(stateDir, "harness-choices.json");
}

/** Same profile whatever the slash style, case or trailing separator. */
export function normalizeRoot(root: string): string {
  return root.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function choiceKey(target: TargetRef): string {
  return `${target.harness}:${normalizeRoot(target.root)}`;
}

export function readHarnessChoices(stateDir: string): HarnessChoices {
  const read = readJsonObject(harnessChoicesPath(stateDir));
  const value = read.state === "ok" ? read.value : {};
  const choices = value.choices && typeof value.choices === "object" ? (value.choices as Record<string, HarnessChoice>) : {};
  const seen = value.seen && typeof value.seen === "object" ? (value.seen as Record<string, string>) : {};
  return { schema: 1, choices, seen };
}

function writeHarnessChoices(stateDir: string, data: HarnessChoices): void {
  writeJsonAtomic(harnessChoicesPath(stateDir), data);
}

/** Records the user's on/off choice for one profile (and marks it seen). */
export function setHarnessChoice(ctx: Pick<Ctx, "stateDir" | "now">, target: TargetRef, enabled: boolean): HarnessChoice {
  const data = readHarnessChoices(ctx.stateDir);
  const key = choiceKey(target);
  const at = ctx.now().toISOString();
  const choice = { enabled, at };
  data.choices[key] = choice;
  data.seen[key] ??= at;
  writeHarnessChoices(ctx.stateDir, data);
  return choice;
}

export function isHarnessOptedOut(stateDir: string, target: TargetRef, data: HarnessChoices = readHarnessChoices(stateDir)): boolean {
  return data.choices[choiceKey(target)]?.enabled === false;
}

/**
 * Consent to write into a profile: turned on by the person, or already written by gbrain-dock (receipt); off wins
 */
export function isHarnessConnected(stateDir: string, target: TargetRef, data: HarnessChoices = readHarnessChoices(stateDir)): boolean {
  const choice = data.choices[choiceKey(target)];
  if (choice) return choice.enabled;
  return Boolean(readReceipt(stateDir, target.harness, target.root)?.items.length);
}

/** Records profiles as seen so later scans no longer flag them as new. Writes only when something is new. */
export function markHarnessTargetsSeen(ctx: Pick<Ctx, "stateDir" | "now">, targets: TargetRef[]): void {
  const data = readHarnessChoices(ctx.stateDir);
  const at = ctx.now().toISOString();
  let isChanged = false;
  for (const target of targets) {
    const key = choiceKey(target);
    if (data.seen[key]) continue;
    data.seen[key] = at;
    isChanged = true;
  }
  if (isChanged) writeHarnessChoices(ctx.stateDir, data);
}

/** True when something gbrain-dock wrote is still in the profile (unchanged or hand-edited). */
export function hasDockConnection(findings: Finding[]): boolean {
  return findings.some((finding) => finding.owner === "gbrain-dock" && (finding.state === "managed" || finding.state === "modified"));
}

/** Discovered targets minus the ones the user turned off; profiles never seen before are flagged isNew. Writes nothing. */
export function targetsToConnect(hctx: HarnessCtx, modules: HarnessModule[] = HARNESSES): ConnectableTarget[] {
  const data = readHarnessChoices(hctx.stateDir);
  const out: ConnectableTarget[] = [];
  for (const module of modules) {
    let targets: Target[];
    try {
      targets = module.detect(hctx);
    } catch {
      // A harness that cannot be scanned has nothing to connect.
      continue;
    }
    for (const target of targets) {
      if (isHarnessOptedOut(hctx.stateDir, target, data)) continue;
      out.push({ module, target, isNew: !data.seen[choiceKey(target)] });
    }
  }
  return out;
}
