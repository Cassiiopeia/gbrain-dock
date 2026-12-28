// One save of a session into its gbrain pages, for automatic saving and the past-conversation import. What is added is
// decided by templates/omp/gbrain-memory.saved-turns.ts.tmpl, the same code the omp/pi extensions run.

import { savedTurnsDir, type OffPeriod } from "../core/capture-off-periods.ts";
import type { Ctx } from "../core/context.ts";
import { sessionCore, type SaveOutcome, type SessionInfo } from "./backfill-page.ts";
import type { McpClient } from "./mcp-client.ts";

/** The page the next save of this session writes. */
export function savedPageSlug(ctx: Ctx, tool: string, session: SessionInfo): string {
  const core = sessionCore(ctx.config);
  return core.readSavedTurns(savedTurnsDir(ctx.stateDir), tool, session.sessionId)?.slug ?? core.pageSlug(tool, session);
}

/** null: nothing to save. Throws when a page cannot be read whole, so the save is tried again. */
export function saveSession(ctx: Ctx, mcp: McpClient, tool: string, session: SessionInfo, periods: readonly OffPeriod[], isOffIncluded: boolean, ingestedVia?: string): Promise<SaveOutcome> {
  return sessionCore(ctx.config).saveTurns(tool, session, periods, isOffIncluded, savedTurnsDir(ctx.stateDir), ctx.config.paths.gbrainHome ?? "", {
    async read(slug) {
      if (!(await mcp.getPage(slug))) return null;
      const page = (await mcp.callTool("get_page", { slug, include_content: true }, { missingOk: true })) as { content?: unknown } | null;
      if (typeof page?.content !== "string") throw new Error(`gbrain get_page: no content for ${slug}`);
      return page.content;
    },
    write: (slug, content) => mcp.putPage(slug, content, ingestedVia),
  });
}
