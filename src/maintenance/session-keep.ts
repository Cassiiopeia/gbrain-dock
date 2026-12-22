// Sessions the person asked to keep although the skip rules call them no conversation: ids in the state folder.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";

export function keptSessionsPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "session-keep.json");
}

/** An unreadable file counts as nothing kept: nothing is removed without a yes on the plan anyway. */
export function readKeptSessions(ctx: Pick<Ctx, "stateDir">): Set<string> {
  const read = readJsonObject(keptSessionsPath(ctx));
  const ids = read.state === "ok" && Array.isArray(read.value.ids) ? read.value.ids : [];
  return new Set(ids.filter((id): id is string => typeof id === "string"));
}

export function keepSession(ctx: Pick<Ctx, "stateDir">, sessionId: string): void {
  writeJsonAtomic(keptSessionsPath(ctx), { ids: [...readKeptSessions(ctx).add(sessionId)] });
}
