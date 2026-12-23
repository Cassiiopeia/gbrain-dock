// Automatic port moves: when another program holds the gbrain port or the web UI port, pick a free one, save it to
// config.json, rewrite the harness connections gbrain-dock installed (they embed the ports) and leave a notice for the
// web UI and the tray. Ports held by this gbrain-dock itself never count as taken, and the other program is never stopped.

import { fixedSetting } from "../core/admin-settings.ts";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { applyConfigPatch } from "../commands/config.ts";
import { makeHarnessCtx } from "../commands/harness.ts";
import { loadConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { targetsToConnect } from "../harness/choices.ts";
import { applyPlan, blockState, fileState, hasPlanWrites, jsonState } from "../harness/executor.ts";
import { readReceipt, type Receipt, type ReceiptItem } from "../harness/receipts.ts";
import type { Plan } from "../harness/types.ts";
import type { HarnessCtx } from "../harness/types.ts";
import { findFreePort, isPortInUse, type PortInUse } from "./ports.ts";
import { realProcessOps } from "./proc.ts";
import { readServerPid, readSupervisor, runDir, supervisorPath } from "./runtime.ts";

export type PortName = "port" | "uiPort";

export interface PortChange {
  name: PortName;
  from: number;
  to: number;
}

export interface PortChangeNotice {
  at: string;
  changes: PortChange[];
  /** Harness targets (harness:target) whose connection was rewritten to the new ports. */
  rewired: string[];
  /** Harness targets that could not be rewritten. */
  failed: string[];
  /** The supervisor that shows this notice; the next supervisor start drops it. */
  shownBy?: number | null;
}

export interface PortAssignDeps {
  inUse?: PortInUse;
  freePort?: (start: number, avoid: number[]) => Promise<number | null>;
  isAlive?: (pid: number) => boolean;
  /** Harness context for rewiring (tests pass a stub token and gbrain runner). */
  harnessCtx?: (ctx: Ctx) => Promise<HarnessCtx>;
}

export interface PortMove {
  change: PortChange;
  rewired: string[];
  failed: string[];
}

export function portChangePath(ctx: Pick<Ctx, "stateDir">): string {
  return join(runDir(ctx), "port-change.json");
}

/** Ports this gbrain-dock holds right now: a live supervisor's UI and gbrain ports, and the gbrain server it spawned. */
export function ownPorts(ctx: Pick<Ctx, "stateDir">, isAlive: (pid: number) => boolean = realProcessOps.isAlive): number[] {
  const out: number[] = [];
  const supervisor = readSupervisor(ctx);
  if (supervisor && isAlive(supervisor.pid)) out.push(supervisor.uiPort, supervisor.port);
  const server = readServerPid(ctx);
  if (server && isAlive(server.pid)) out.push(server.port);
  return out.filter((port) => Number.isInteger(port));
}

/** True when another program listens on the port (a port of this gbrain-dock does not count). */
export async function isTakenByOther(ctx: Ctx, port: number, deps: PortAssignDeps = {}): Promise<boolean> {
  if (ownPorts(ctx, deps.isAlive).includes(port)) return false;
  return (deps.inUse ?? ((p: number) => isPortInUse(p)))(port);
}

/** A free replacement for one of the two ports, never the other configured port or a port of this gbrain-dock. */
export async function pickPort(ctx: Ctx, name: PortName, deps: PortAssignDeps = {}): Promise<number | null> {
  const other = name === "port" ? ctx.config.uiPort : ctx.config.port;
  const avoid = [ctx.config[name], other, ...ownPorts(ctx, deps.isAlive)];
  const free = deps.freePort ?? ((start: number, skip: number[]) => findFreePort(start, skip, deps.inUse ? { inUse: deps.inUse } : {}));
  return free(ctx.config[name] + 1, avoid);
}

function isEditedByHand(receipt: Receipt, item: ReceiptItem): boolean {
  if (item.kind === "file") return fileState(receipt, item.path) === "modified";
  if (item.kind === "json") return jsonState(receipt, item.path, item.pointer, item.jsonc) === "modified";
  if (item.kind === "block") return blockState(receipt, item.path, item.id) === "modified";
  return false;
}

/** True when the plan leaves an gbrain-dock item as is because it was edited by hand; it keeps the old port. */
function leavesEditedItem(receipt: Receipt, plan: Plan): boolean {
  const skipped = new Set(plan.steps.filter((step) => step.op === "skip").map((step) => step.item));
  return receipt.items.some((item) => skipped.has(item.item) && isEditedByHand(receipt, item));
}

/** Rewrite the targets gbrain-dock installed (it holds a receipt for them) so they use the current ports; profiles the user turned off are left alone. Run steps are left out. */
export async function rewireHarnesses(ctx: Ctx, deps: PortAssignDeps = {}): Promise<{ rewired: string[]; failed: string[] }> {
  const rewired: string[] = [];
  const failed: string[] = [];
  const hctx = await (deps.harnessCtx ?? ((c: Ctx) => makeHarnessCtx(c)))(ctx);
  for (const { module, target } of targetsToConnect(hctx)) {
    const receipt = readReceipt(ctx.stateDir, module.id, target.root);
    if (!receipt?.items.length) continue;
    const label = `${module.id}:${target.id}`;
    const owned = new Set(receipt.items.map((item) => item.item));
    try {
      const plan = await module.plan(hctx, target, "install");
      const scoped = { ...plan, steps: plan.steps.filter((step) => step.op !== "run" && owned.has(step.item)) };
      const leftAsIs = leavesEditedItem(receipt, scoped);
      if (!hasPlanWrites(scoped)) {
        if (leftAsIs) failed.push(label);
        continue;
      }
      const result = await applyPlan(hctx, scoped);
      // A step left as is (edited by hand, foreign, invalid JSON) still points at the old port.
      const notRewired = leftAsIs || result.results.some((step) => step.outcome === "failed" || step.outcome.startsWith("skipped_"));
      (notRewired ? failed : rewired).push(label);
    } catch {
      // Reported as a failed target; the other targets are still rewired.
      failed.push(label);
    }
  }
  return { rewired, failed };
}

export function readPortChange(ctx: Pick<Ctx, "stateDir">): PortChangeNotice | null {
  const read = readJsonObject(portChangePath(ctx));
  if (read.state !== "ok" || !Array.isArray(read.value.changes)) return null;
  return read.value as unknown as PortChangeNotice;
}

export function clearPortChange(ctx: Pick<Ctx, "stateDir">): void {
  rmSync(portChangePath(ctx), { force: true });
}

/** Called at supervisor start: drops a notice an earlier supervisor already showed, takes over a new one. */
export function claimPortChange(ctx: Pick<Ctx, "stateDir">, pid: number): PortChangeNotice | null {
  const notice = readPortChange(ctx);
  if (!notice) return null;
  if (notice.shownBy && notice.shownBy !== pid) {
    clearPortChange(ctx);
    return null;
  }
  const claimed = { ...notice, shownBy: pid };
  writeJsonAtomic(portChangePath(ctx), claimed);
  return claimed;
}

/** Adds a move to the pending notice (or starts a new one); a port moved twice keeps its first "from". */
export function recordPortChange(ctx: Ctx, move: PortMove, shownBy: number | null = null): PortChangeNotice {
  const previous = readPortChange(ctx);
  const isSameRun = previous && (!previous.shownBy || previous.shownBy === shownBy);
  const changes = isSameRun ? previous.changes.filter((change) => change.name !== move.change.name) : [];
  const earlier = isSameRun ? previous.changes.find((change) => change.name === move.change.name) : undefined;
  changes.push({ ...move.change, from: earlier?.from ?? move.change.from });
  const notice: PortChangeNotice = {
    at: ctx.now().toISOString(),
    changes,
    rewired: [...new Set([...(isSameRun ? previous.rewired : []), ...move.rewired])],
    failed: move.failed,
    shownBy: shownBy ?? (isSameRun ? previous.shownBy ?? null : null),
  };
  writeJsonAtomic(portChangePath(ctx), notice);
  return notice;
}

/**
 * Move one port to a free one: save it, update ctx.config, rewire gbrain-dock's harness connections and record the notice.
 * Null when no free port is found or the running value came from --port (then nothing is saved).
 */
export async function movePort(ctx: Ctx, name: PortName, deps: PortAssignDeps & { shownBy?: number | null } = {}): Promise<PortMove | null> {
  const from = ctx.config[name];
  if (loadConfig(ctx.stateDir)[name] !== from || fixedSetting(ctx.stateDir, name)) return null;
  const to = await pickPort(ctx, name, deps);
  if (to === null) return null;
  applyConfigPatch(ctx, { [name]: to });
  ctx.config[name] = to;
  const supervisor = readSupervisor(ctx);
  if (supervisor?.pid === process.pid) writeJsonAtomic(supervisorPath(ctx), { ...supervisor, [name]: to });
  let wiring: { rewired: string[]; failed: string[] };
  try {
    wiring = await rewireHarnesses(ctx, deps);
  } catch (e) {
    // The port already moved; a failed harness scan is reported in the move, not thrown.
    wiring = { rewired: [], failed: [`harness scan: ${errorMessage(e)}`] };
  }
  const move: PortMove = { change: { name, from, to }, ...wiring };
  recordPortChange(ctx, move, deps.shownBy ?? null);
  return move;
}
