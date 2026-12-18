// Sessions that are no conversation of a person stay out of the overview, the recent captures and the summary backlog.

import { describe, expect, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listRecentCaptures } from "../src/maintenance/captures.ts";
import { buildSessionsOverview } from "../src/maintenance/sessions-overview.ts";
import { applyCleanup, planCleanup, restoreCleanup } from "../src/maintenance/session-cleanup.ts";
import { sessionCore } from "../src/maintenance/backfill-page.ts";
import { fakeMcp, REAL_CWD, seedStoredSessions, session, turn, withSkip } from "./session-fixtures.ts";

describe("stored sessions that are no conversation", () => {
  test("the counts, the tool list, the list and the recent captures show conversations only", () => {
    const ctx = seedStoredSessions();
    const overview = buildSessionsOverview(ctx);
    expect(overview.totals).toMatchObject({ sessions: 1, summarized: 0, pending: 1 });
    expect(overview.tools.map((tool) => [tool.tool, tool.sessions])).toEqual([["claude-code", 1]]);
    expect(overview.items.map((item) => item.sessionId)).toEqual(["real-1"]);
    expect(overview.matched).toBe(1);
    const recent = listRecentCaptures(ctx, 20);
    expect(recent.total).toBe(1);
    expect(recent.items.map((item) => item.sessionId)).toEqual(["real-1"]);
  });

  test("with the setting off every stored session is counted as before", () => {
    const ctx = seedStoredSessions();
    ctx.config = withSkip(false);
    expect(buildSessionsOverview(ctx).totals.sessions).toBe(3);
    expect(listRecentCaptures(ctx, 20).total).toBe(3);
  });

  test("a session that gains a real message is counted again, one that did not change keeps its verdict", () => {
    const ctx = seedStoredSessions();
    expect(buildSessionsOverview(ctx).totals.sessions).toBe(1);
    const sessionsDir = join(ctx.gbrainHome, ".gbrain", "content", "fc5cc320-7e0c-4830-b32c-37172e31c43b", "default", "sessions", "claude-code", "2026-12-17");
    const greetingFile = readdirSync(sessionsDir).find((name) => name.startsWith("greet1"))!;
    const longer = sessionCore(withSkip(false)).sessionPage("claude-code", session("greet-1", REAL_CWD, turn("user", "hello"), turn("assistant", "a"), turn("user", "now fix typo in README line 3"), turn("assistant", "done")))!;
    writeFileSync(join(sessionsDir, greetingFile), longer.content);
    expect(buildSessionsOverview(ctx).totals.sessions).toBe(2);
  });

  test("the plan and the overview agree on which sessions are left out, and the plan counts what a restore would put back", async () => {
    const ctx = seedStoredSessions();
    const before = planCleanup(ctx);
    expect(before.candidates).toHaveLength(2);
    expect(before.restorablePages).toBe(0);
    const mcp = fakeMcp();
    await applyCleanup(ctx, mcp);
    expect(planCleanup(ctx).restorablePages).toBe(3);
    await restoreCleanup(ctx, mcp);
    expect(planCleanup(ctx).restorablePages).toBe(0);
  });
});
