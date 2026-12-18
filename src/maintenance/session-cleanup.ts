// Cleanup of sessions already stored that are no conversation of a person: found with the rules of the import,
// removed softly (gbrain keeps a deleted page for 72 hours) and put back from the record the removal leaves in the state folder.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { CLEANUP_RESTORE_HOURS, type SessionCleanupCandidate, type SessionCleanupPlan, type SessionCleanupResult, type SessionRestoreResult, type SessionSkipReason } from "../core/sessions-overview.ts";
import { worklogsOf } from "./captures.ts";
import { callWrite, type McpClient } from "./mcp-client.ts";
import { skipReasonOfStoredSession } from "./session-skip.ts";
import { contentRoot, localDate, readSessions, worklogSlug } from "./worklog.ts";

interface RemovalRun {
  /** ISO time of the removal. */
  at: string;
  slugs: string[];
}

const HOUR_MS = 3_600_000;

export function cleanupRecordPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "session-cleanup.json");
}

/** Removals still inside gbrain's recovery window; an unreadable record counts as none. */
function readRecentRuns(ctx: Ctx): RemovalRun[] {
  const read = readJsonObject(cleanupRecordPath(ctx));
  const runs = read.state === "ok" && Array.isArray(read.value.runs) ? (read.value.runs as RemovalRun[]) : [];
  const oldest = ctx.now().getTime() - CLEANUP_RESTORE_HOURS * HOUR_MS;
  return runs.filter((run) => Array.isArray(run.slugs) && Date.parse(run.at) >= oldest);
}

function writeRuns(ctx: Ctx, runs: RemovalRun[]): void {
  writeJsonAtomic(cleanupRecordPath(ctx), { runs });
}

/** Stored sessions the rules call no conversation, with the pages that go with them. Nothing is changed. */
export function planCleanup(ctx: Ctx): SessionCleanupPlan {
  const byReason: Record<SessionSkipReason, number> = { "tool-folder": 0, "tool-instruction": 0, "greeting-only": 0, empty: 0 };
  const plan: SessionCleanupPlan = { candidates: [], byReason, pages: 0, restoreHours: CLEANUP_RESTORE_HOURS };
  let root: string;
  try {
    root = contentRoot(ctx);
  } catch (error) {
    // No content folder yet: gbrain stored nothing, so there is nothing to clean.
    if (error instanceof DockError && error.code === "worklog_no_content") return plan;
    throw error;
  }
  const worklogs = worklogsOf(root);
  for (const session of readSessions(root, localDate(ctx.now()))) {
    const reason = skipReasonOfStoredSession(ctx.config, session);
    if (!reason) continue;
    const [, date, id] = worklogSlug(session).split("/");
    const worklog = worklogs.has(`${date}/${id}`) ? worklogSlug(session) : null;
    const candidate: SessionCleanupCandidate = { sessionId: session.id, tool: session.slugs[0]?.split("/")[1] ?? "", title: session.title, cwd: session.cwd || null, reason, slugs: session.slugs, worklog };
    plan.candidates.push(candidate);
    byReason[reason]++;
    plan.pages += session.slugs.length + (worklog ? 1 : 0);
  }
  return plan;
}

/** Soft-deletes the planned sessions and their worklog pages; the removed slugs are recorded so restoreCleanup can put them back. */
export async function applyCleanup(ctx: Ctx, mcp: McpClient, log: (line: string) => void = () => {}): Promise<SessionCleanupResult> {
  const plan = planCleanup(ctx);
  const result: SessionCleanupResult = { removedSessions: 0, removedPages: 0, failures: [], restoreHours: CLEANUP_RESTORE_HOURS };
  const removedSlugs: string[] = [];
  for (const candidate of plan.candidates) {
    const slugs = candidate.worklog ? [...candidate.slugs, candidate.worklog] : candidate.slugs;
    try {
      for (const slug of slugs) {
        await mcp.deletePage(slug);
        removedSlugs.push(slug);
      }
      result.removedSessions++;
      result.removedPages += slugs.length;
    } catch (error) {
      // One session failing leaves the rest of its pages; the next cleanup finds them again.
      result.failures.push({ sessionId: candidate.sessionId, reason: errorMessage(error) });
      log(`[sessions cleanup] ${candidate.sessionId} not removed: ${errorMessage(error)}`);
    }
  }
  if (removedSlugs.length) writeRuns(ctx, [...readRecentRuns(ctx), { at: ctx.now().toISOString(), slugs: removedSlugs }]);
  log(`[sessions cleanup] removed ${result.removedSessions} session(s), ${result.removedPages} page(s); restorable for ${CLEANUP_RESTORE_HOURS} h`);
  return result;
}

/** restore_page asks for the revision of the deleted page (read with include_deleted); a page gbrain no longer holds is an error. */
async function restorePage(mcp: McpClient, slug: string): Promise<void> {
  const page = await mcp.callTool("get_page", { slug, include_deleted: true }, { missingOk: true });
  const revision = typeof page === "object" && page !== null ? (page as { revision?: unknown }).revision : undefined;
  if (typeof revision !== "string") throw new Error("gbrain no longer holds this page (the recovery window ended)");
  await callWrite(mcp, "restore_page", { slug, expected_revision: revision });
}

/** Puts back every page the cleanups of the last 72 hours removed; a page that cannot be restored stays in the record until its window ends. */
export async function restoreCleanup(ctx: Ctx, mcp: McpClient, log: (line: string) => void = () => {}): Promise<SessionRestoreResult> {
  const result: SessionRestoreResult = { restoredPages: 0, failures: [] };
  const kept: RemovalRun[] = [];
  for (const run of readRecentRuns(ctx)) {
    const left: string[] = [];
    for (const slug of run.slugs) {
      try {
        await restorePage(mcp, slug);
        result.restoredPages++;
      } catch (error) {
        // A page past its recovery window or refused: reported, and kept in the record while its window lasts.
        result.failures.push({ slug, reason: errorMessage(error) });
        left.push(slug);
      }
    }
    if (left.length) kept.push({ at: run.at, slugs: left });
  }
  writeRuns(ctx, kept);
  log(`[sessions cleanup] restored ${result.restoredPages} page(s), ${result.failures.length} failed`);
  return result;
}
