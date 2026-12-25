// One save of a session into its gbrain page, for automatic saving and the past-conversation import: the record of saved
// turns decides what is added (templates/omp/gbrain-memory.saved-turns.ts.tmpl, shared with the omp/pi extensions).

import { savedTurnsDir, type OffPeriod } from "../core/capture-off-periods.ts";
import type { Ctx } from "../core/context.ts";
import { sessionCore, type SessionInfo } from "./backfill-page.ts";
import type { McpClient } from "./mcp-client.ts";

export type SaveOutcome = { slug: string; isWritten: boolean; hasSkipped: boolean } | null;

/** The page the next save of this session writes. */
export function savedPageSlug(ctx: Ctx, tool: string, session: SessionInfo): string {
  const core = sessionCore(ctx.config);
  return core.readSavedTurns(savedTurnsDir(ctx.stateDir), tool, session.sessionId)?.slug ?? core.pageSlug(tool, session);
}

/** null: nothing to save, or the stored page cannot be read whole and is left alone. */
export async function saveSession(ctx: Ctx, mcp: McpClient, tool: string, session: SessionInfo, periods: readonly OffPeriod[], isOffIncluded: boolean, ingestedVia?: string): Promise<SaveOutcome> {
  const core = sessionCore(ctx.config);
  const dir = savedTurnsDir(ctx.stateDir);
  const target = savedPageSlug(ctx, tool, session);
  let stored: string | null = null;
  if (await mcp.getPage(target)) {
    const page = (await mcp.callTool("get_page", { slug: target, include_content: true }, { missingOk: true })) as { content?: unknown } | null;
    if (typeof page?.content !== "string") return null;
    stored = page.content;
  }
  const plan = core.planSave(tool, session, core.readSavedTurns(dir, tool, session.sessionId), stored, periods, isOffIncluded);
  if (!plan) return null;
  if (plan.content !== null) await mcp.putPage(plan.slug, plan.content, ingestedVia);
  core.writeSavedTurns(dir, tool, session.sessionId, plan.record);
  return { slug: plan.slug, isWritten: plan.content !== null, hasSkipped: plan.record.skipped.length > 0 };
}
