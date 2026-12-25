// Cleanup of sessions already stored that are no conversation of a person: found with the rules of the import,
// removed softly (gbrain keeps a deleted page for 72 hours) and put back from the record the removal leaves in the state folder.
// Before a removal the pages are copied (session-copies.ts), so they outlive gbrain's window.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { CLEANUP_RESTORE_HOURS, type SessionCleanupCandidate, type SessionCleanupPlan, type SessionCleanupResult, type SessionRestoreResult, type SessionSkipReason } from "../core/sessions-overview.ts";
import { loadSessionRows, worklogKey, worklogsOf } from "./captures.ts";
import { callWrite, type McpClient } from "./mcp-client.ts";
import { listSessionCopies, newCopyFolder, pruneSessionCopies, SESSION_COPY_KEEP_DAYS, writeSessionCopy } from "./session-copies.ts";
import { skipReasonsOfRows } from "./session-skip.ts";

interface RemovalRun {
  /** ISO time of the removal. */
  at: string;
  slugs: string[];
}

const HOUR_MS = 3_600_000;

export function cleanupRecordPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "session-cleanup.json");
}

/** The pages as gbrain holds them now; a page that is already gone has nothing to keep. */
async function readPages(mcp: McpClient, slugs: string[]): Promise<{ slug: string; page: unknown }[]> {
  const pages: { slug: string; page: unknown }[] = [];
  for (const slug of slugs) {
    // Without include_content a large page comes back as its first window only
    const page = await mcp.callTool("get_page", { slug, include_content: true }, { missingOk: true });
    if ((page as { truncated?: unknown } | null)?.truncated) throw new Error(`only part of ${slug} could be read, so it was not copied`);
    if (page !== null) pages.push({ slug, page });
  }
  return pages;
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
  const restorablePages = readRecentRuns(ctx).reduce((sum, run) => sum + run.slugs.length, 0);
  const plan: SessionCleanupPlan = { candidates: [], byReason, pages: 0, restoreHours: CLEANUP_RESTORE_HOURS, restorablePages, copyKeepDays: SESSION_COPY_KEEP_DAYS, latestCopy: listSessionCopies(ctx)[0] ?? null };
  // No content folder yet (or no sessions folder): gbrain stored nothing, so there is nothing to clean.
  const loaded = loadSessionRows(ctx);
  if (!loaded) return plan;
  const reasons = skipReasonsOfRows(ctx, loaded.root, loaded.rows);
  const worklogs = worklogsOf(loaded.root);
  for (const row of [...loaded.rows].sort((a, b) => (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0))) {
    const reason = reasons.get(row.sessionId);
    if (!reason) continue;
    const { date, id } = worklogKey(row);
    const worklog = worklogs.has(`${date}/${id}`) ? `worklog/${date}/${id}` : null;
    const slugs = row.pages.map((page) => page.slug).sort();
    plan.candidates.push({ sessionId: row.sessionId, tool: row.tool, title: row.title, cwd: row.cwd || null, reason, slugs, worklog });
    byReason[reason]++;
    plan.pages += slugs.length + (worklog ? 1 : 0);
  }
  return plan;
}

/** Copies, then soft-deletes the planned sessions and their worklog pages; the removed slugs are recorded so restoreCleanup can put them back. */
export async function applyCleanup(ctx: Ctx, mcp: McpClient, log: (line: string) => void = () => {}): Promise<SessionCleanupResult> {
  const plan = planCleanup(ctx);
  const result: SessionCleanupResult = { removedSessions: 0, removedPages: 0, failures: [], restoreHours: CLEANUP_RESTORE_HOURS, copyKeepDays: SESSION_COPY_KEEP_DAYS };
  // Written before each removal: after a power cut "Undo" still knows every page that went
  const earlier = readRecentRuns(ctx);
  const removal: RemovalRun = { at: ctx.now().toISOString(), slugs: [] };
  const record = () => writeRuns(ctx, removal.slugs.length ? [...earlier, removal] : earlier);
  const copyFolder = newCopyFolder(ctx);
  pruneSessionCopies(ctx, log);
  for (const [number, candidate] of plan.candidates.entries()) {
    const slugs = candidate.worklog ? [...candidate.slugs, candidate.worklog] : candidate.slugs;
    try {
      // Copy on disk first (conversation text, this user only): a session whose copy fails is not removed
      writeSessionCopy(copyFolder, number + 1, candidate.sessionId, await readPages(mcp, slugs));
      result.copyFolder = copyFolder;
      for (const slug of slugs) {
        removal.slugs.push(slug);
        record();
        try {
          await mcp.deletePage(slug);
        } catch (error) {
          // Out of the record only when the page is seen to be there still: a lost answer may hide a removal
          if ((await mcp.callTool("get_page", { slug }, { missingOk: true }).catch(() => null)) !== null) {
            removal.slugs.pop();
            record();
          }
          throw error;
        }
        result.removedPages++;
      }
      result.removedSessions++;
    } catch (error) {
      // One session failing leaves the rest of its pages; the next cleanup finds them again.
      result.failures.push({ sessionId: candidate.sessionId, reason: errorMessage(error) });
      log(`[sessions cleanup] ${candidate.sessionId} not removed: ${errorMessage(error)}`);
    }
  }
  log(`[sessions cleanup] removed ${result.removedSessions} session(s), ${result.removedPages} page(s); restorable for ${CLEANUP_RESTORE_HOURS} h; copy: ${result.copyFolder ?? "none"}`);
  return result;
}

/** restore_page asks for the revision of the deleted page (read with include_deleted); a page gbrain no longer holds is an error. */
async function restorePage(mcp: McpClient, slug: string): Promise<boolean> {
  // Recorded, but a power cut came before the removal: the page is still there
  if ((await mcp.callTool("get_page", { slug }, { missingOk: true })) !== null) return false;
  const page = await mcp.callTool("get_page", { slug, include_deleted: true }, { missingOk: true });
  const revision = typeof page === "object" && page !== null ? (page as { revision?: unknown }).revision : undefined;
  if (typeof revision !== "string") throw new Error("gbrain no longer holds this page (the recovery window ended)");
  await callWrite(mcp, "restore_page", { slug, expected_revision: revision });
  return true;
}

/** Puts back every page the cleanups of the last 72 hours removed; a page that cannot be restored stays in the record until its window ends. */
export async function restoreCleanup(ctx: Ctx, mcp: McpClient, log: (line: string) => void = () => {}): Promise<SessionRestoreResult> {
  const result: SessionRestoreResult = { restoredPages: 0, failures: [] };
  const kept: RemovalRun[] = [];
  for (const run of readRecentRuns(ctx)) {
    const left: string[] = [];
    for (const slug of run.slugs) {
      try {
        if (await restorePage(mcp, slug)) result.restoredPages++;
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
