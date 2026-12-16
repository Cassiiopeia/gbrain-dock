// One-time notice after an update: AI tools that are connected while there is no record that the person chose it.
// Receipt (something gbrain-dock wrote) and no recorded choice, whatever the version > list kept in <stateDir>/legacy-connections-notice.json
// Nothing is changed until the person answers: keep (default) leaves the connection, disconnect removes it and stays off.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { choiceKey, readHarnessChoices } from "./choices.ts";
import { listReceipts } from "./receipts.ts";
import { getHarness } from "./registry.ts";

export interface LegacyConnection {
  harness: string;
  /** Profile id inside the tool (the value `harness remove --target` takes). */
  target: string;
  /** Name shown to the person: the tool, plus the profile when it is not the default one. */
  label: string;
}

interface LegacyNoticeState {
  schema: 1;
  /** pending: shown until answered; answered: never shown again; none: nothing to tell (new install or nothing connected). */
  status: "pending" | "answered" | "none";
  connections: LegacyConnection[];
  createdAt: string;
  answeredAt?: string;
}

export interface LegacyNoticeView {
  isPending: boolean;
  connections: LegacyConnection[];
}

export const legacyNoticePath = (ctx: Pick<Ctx, "stateDir">): string => join(ctx.stateDir, "legacy-connections-notice.json");

function readState(ctx: Pick<Ctx, "stateDir">): LegacyNoticeState | null {
  const read = readJsonObject(legacyNoticePath(ctx));
  return read.state === "ok" ? (read.value as unknown as LegacyNoticeState) : null;
}

function labelOf(harness: string, target: string): string {
  const name = getHarness(harness)?.label ?? harness;
  return target === "default" ? name : `${name} (${target})`;
}

/**
 * Takes the list once per state folder, at the first start (a new install has no receipts yet and is recorded as \"none\")
 * Later calls do nothing: a new install finds no receipts and is recorded as "none"
 */
export function snapshotLegacyConnections(ctx: Pick<Ctx, "stateDir" | "now">): void {
  if (readState(ctx)) return;
  const choices = readHarnessChoices(ctx.stateDir);
  const connections: LegacyConnection[] = listReceipts(ctx.stateDir)
    .filter((receipt) => receipt.items.length > 0)
    .filter((receipt) => !choices.choices[choiceKey({ harness: receipt.harness as never, root: receipt.root })])
    .map((receipt) => ({ harness: receipt.harness, target: receipt.target, label: labelOf(receipt.harness, receipt.target) }))
    // Same order on every start (directory listing order differs between systems)
    .sort((a, b) => a.label.localeCompare(b.label));
  const state: LegacyNoticeState = { schema: 1, status: connections.length ? "pending" : "none", connections, createdAt: ctx.now().toISOString() };
  writeJsonAtomic(legacyNoticePath(ctx), state);
}

export function readLegacyNotice(ctx: Pick<Ctx, "stateDir">): LegacyNoticeView {
  const state = readState(ctx);
  return state?.status === "pending" ? { isPending: true, connections: state.connections } : { isPending: false, connections: [] };
}

/** Records the answer: the notice is never shown again, whatever was chosen. */
export function markLegacyNoticeAnswered(ctx: Pick<Ctx, "stateDir" | "now">): void {
  const state = readState(ctx);
  if (!state || state.status !== "pending") return;
  writeJsonAtomic(legacyNoticePath(ctx), { ...state, status: "answered", answeredAt: ctx.now().toISOString() } satisfies LegacyNoticeState);
}
