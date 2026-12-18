// Case 4 of the issue: sessions stored before are found, removed softly and can be put back for 72 hours.

import { describe, expect, test } from "bun:test";
import { CLEANUP_RESTORE_HOURS } from "../src/core/sessions-overview.ts";
import { applyCleanup, planCleanup, restoreCleanup } from "../src/maintenance/session-cleanup.ts";
import { fakeMcp, seedStoredSessions } from "./session-fixtures.ts";

describe("cleanup of sessions stored before", () => {
  test("the plan names the sessions and their worklog pages; the removal is recorded and restorable", async () => {
    const ctx = seedStoredSessions();
    const plan = planCleanup(ctx);
    expect(plan.candidates.map((candidate) => [candidate.sessionId, candidate.reason, candidate.worklog])).toEqual([
      ["greet-1", "greeting-only", "worklog/2026-12-17/greet1"],
      ["run-1", "tool-folder", null],
    ]);
    expect(plan.pages).toBe(3);

    const mcp = fakeMcp();
    const removed = await applyCleanup(ctx, mcp);
    expect(removed).toMatchObject({ removedSessions: 2, removedPages: 3, failures: [], restoreHours: CLEANUP_RESTORE_HOURS });
    expect(mcp.deletes.sort()).toEqual(["sessions/claude-code/2026-12-17/greet1", "sessions/claude-code/2026-12-17/run1", "worklog/2026-12-17/greet1"]);

    const restored = await restoreCleanup(ctx, mcp);
    expect(restored).toEqual({ restoredPages: 3, failures: [] });
    expect(mcp.restores).toHaveLength(3);
    expect(mcp.restores[0]).toMatchObject({ expected_revision: "rev-deleted" });
    expect((await restoreCleanup(ctx, mcp)).restoredPages).toBe(0);
  });

  test("a removal older than the recovery window is not restored", async () => {
    const ctx = seedStoredSessions();
    const mcp = fakeMcp();
    await applyCleanup(ctx, mcp);
    const later = new Date(ctx.now().getTime() + (CLEANUP_RESTORE_HOURS + 1) * 3_600_000);
    ctx.now = () => later;
    expect((await restoreCleanup(ctx, mcp)).restoredPages).toBe(0);
    expect(mcp.restores).toHaveLength(0);
  });

  test("a page that fails to delete is reported and left for the next cleanup", async () => {
    const ctx = seedStoredSessions();
    const mcp = fakeMcp();
    mcp.deletePage = async () => {
      throw new Error("gbrain delete_page HTTP 500: boom");
    };
    const result = await applyCleanup(ctx, mcp);
    expect(result.removedSessions).toBe(0);
    expect(result.failures).toHaveLength(2);
    expect(planCleanup(ctx).candidates).toHaveLength(2);
  });
});
