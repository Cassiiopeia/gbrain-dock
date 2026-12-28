// What automatic saving remembers, in <stateDir>/auto-save.json: when it was on, which files it has handled and which
// session pages hold only a part of their conversation.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";

/** A period saving was on; an open one has no end. Only messages inside such a period are saved. */
export interface OnPeriod {
  from: string;
  to: string | null;
}

export interface FailingFile {
  since: string;
  /** Failures in a row. */
  times?: number;
  reason: string;
  /** The page folder that is gone, when that is why. */
  folder?: string;
}

export interface AutoSaveState {
  version: 1;
  periods: OnPeriod[];
  lastSavedAt: string | null;
  /** Change stamp of each session file as last handled. */
  files: Record<string, string>;
  /** Session files whose last save failed; an entry goes when the file is saved or is gone. */
  failing: Record<string, FailingFile>;
  /** Sessions whose page leaves out messages from before saving was on. */
  partialIds: string[];
}

const statePath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "auto-save.json");

export function readAutoSaveState(ctx: Pick<Ctx, "stateDir">): AutoSaveState {
  const read = readJsonObject(statePath(ctx));
  const value = (read.state === "ok" ? read.value : {}) as Partial<AutoSaveState>;
  return { version: 1, periods: value.periods ?? [], lastSavedAt: value.lastSavedAt ?? null, files: value.files ?? {}, failing: value.failing ?? {}, partialIds: value.partialIds ?? [] };
}

/** Read, change and write in one synchronous step: the watcher and the past-conversation import share the file. */
export function updateAutoSaveState(ctx: Pick<Ctx, "stateDir">, change: (state: AutoSaveState) => void): AutoSaveState {
  const state = readAutoSaveState(ctx);
  change(state);
  writeJsonAtomic(statePath(ctx), state, { indent: 0 });
  return state;
}

/** A partial page leaves turns out: an import that includes them still has something to add. */
export function markPartial(ctx: Pick<Ctx, "stateDir">, sessionId: string, isPartial: boolean): void {
  updateAutoSaveState(ctx, (state) => void (state.partialIds = [...state.partialIds.filter((id) => id !== sessionId), ...(isPartial ? [sessionId] : [])]));
}
