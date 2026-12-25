// What automatic saving remembers, in <stateDir>/auto-save.json: when it was on, which files it has handled and which
// session pages hold only a part of their conversation.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { sessionCore } from "./backfill-page.ts";
import type { McpClient } from "./mcp-client.ts";

/** A period saving was on; an open one has no end. Only messages inside such a period are saved. */
export interface OnPeriod {
  from: string;
  to: string | null;
}

export interface AutoSaveState {
  version: 1;
  periods: OnPeriod[];
  lastSavedAt: string | null;
  /** Change stamp of each session file as last handled. */
  files: Record<string, string>;
  /** Sessions whose page leaves out messages from before saving was on. */
  partialIds: string[];
}

const statePath = (ctx: Pick<Ctx, "stateDir">) => join(ctx.stateDir, "auto-save.json");

export function readAutoSaveState(ctx: Pick<Ctx, "stateDir">): AutoSaveState {
  const read = readJsonObject(statePath(ctx));
  const value = (read.state === "ok" ? read.value : {}) as Partial<AutoSaveState>;
  return { version: 1, periods: value.periods ?? [], lastSavedAt: value.lastSavedAt ?? null, files: value.files ?? {}, partialIds: value.partialIds ?? [] };
}

/** Read, change and write in one synchronous step: the watcher and the past-conversation import share the file. */
export function updateAutoSaveState(ctx: Pick<Ctx, "stateDir">, change: (state: AutoSaveState) => void): AutoSaveState {
  const state = readAutoSaveState(ctx);
  change(state);
  writeJsonAtomic(statePath(ctx), state, { indent: 0 });
  return state;
}

/** The import writes the whole conversation over a partial page; it is no longer a partial one then. */
export async function replacePartialPage(ctx: Ctx, mcp: McpClient, page: { slug: string; content: string; dropped: number }, sessionId: string): Promise<"imported" | "existing"> {
  const read = (await mcp.callTool("get_page", { slug: page.slug, include_content: true }, { missingOk: true })) as { content?: unknown } | null;
  // A stored page only grows
  const content = read ? sessionCore(ctx.config).grownPage(page, typeof read.content === "string" ? read.content : "") : page.content;
  if (content === null) return "existing";
  await mcp.putPage(page.slug, content);
  updateAutoSaveState(ctx, (state) => void (state.partialIds = state.partialIds.filter((id) => id !== sessionId)));
  return "imported";
}
