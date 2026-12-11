// When an install may take the gbrain server or gbrain-dock down: no AI tool call in the last minutes, an idle maintenance queue,
// or inside a scheduled maintenance window. The signal is the "dispatch op=" line the gbrain server logs for each tool call.

import { loadConfig } from "../core/config.ts";
import type { QueueSnapshot } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { queueState } from "../core/update.ts";
import { previousRunAt } from "../maintenance/schedule.ts";
import { readUpdateResult } from "./update-job.ts";

export const QUIET_MS = 10 * 60_000;
/** The quiet time left once an update has been deferred for MAX_DEFER_MS. */
export const RELAXED_QUIET_MS = 60_000;
export const MAX_DEFER_MS = 24 * 60 * 60_000;
/** No install this long after gbrain-dock restarted itself for an update. */
export const RESTART_SKIP_MS = 30 * 60_000;
/** A maintenance slot counts as a window this long after its time. */
export const WINDOW_MS = 20 * 60_000;

const TOOL_CALL = /\bdispatch op=/;

/** True for a gbrain server output line that records one tool call. */
export function isToolCallLine(text: string): boolean {
  return TOOL_CALL.test(text);
}

export interface QuietDeps {
  ctx: Ctx;
  queue: { snapshot(): QueueSnapshot };
  /** Newest of the last tool call and the last gbrain server start, as epoch ms; null when neither is known. */
  lastActivityAt: () => number | null;
}

export type InstallGate = { ok: true; via: "quiet" | "window" } | { ok: false; reason: string };

export function installGate(deps: QuietDeps, opts: { quietMs?: number } = {}): InstallGate {
  const now = deps.ctx.now();
  const restarted = readUpdateResult(deps.ctx);
  const restartedAt = restarted ? Date.parse(restarted.finishedAt) : NaN;
  if (Number.isFinite(restartedAt) && now.getTime() - restartedAt < RESTART_SKIP_MS) return { ok: false, reason: "gbrain-dock restarted for an update a moment ago" };
  const queue = queueState(deps.queue.snapshot());
  if (queue.state === "busy") return { ok: false, reason: `the maintenance queue is busy (${queue.detail})` };
  const slot = previousRunAt(loadConfig(deps.ctx.stateDir).schedule, now);
  if (slot && now.getTime() - slot.getTime() < WINDOW_MS) return { ok: true, via: "window" };
  const quietMs = opts.quietMs ?? QUIET_MS;
  const last = deps.lastActivityAt();
  if (last !== null && now.getTime() - last < quietMs) return { ok: false, reason: "AI tools called gbrain in the last few minutes" };
  return { ok: true, via: "quiet" };
}
