// The recent-captures list: sessions gbrain stored under its content folder (sessions/<tool>/<date>/...), newest first,
// with whether a worklog page summarizes them and which model did it. Page headers are read once per file change.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError, type WorklogEntry } from "../core/contract.ts";
import type { CaptureItem } from "../core/maintenance-progress.ts";
import { contentRoot, isDirectory, readUtf8 } from "./worklog-files.ts";
import { readWorklogOrigins } from "./worklog-origin.ts";
import { listWorklogsIn } from "./worklog-view.ts";
import { dateOfSlug, localDate, sessionFrontmatter, worklogSlug } from "./worklog.ts";

const HEADER_CHARS = 4096;
const TOOL_PREFIX = /^\[[^\]]+\]\s*/;

interface PageInfo {
  signature: string;
  sessionId: string;
  title: string;
  cwd: string;
}

/** Header of each page by path; a page with the same time and size is not read again. */
const pageCache = new Map<string, PageInfo>();

export interface SessionRow {
  sessionId: string;
  tool: string;
  title: string;
  cwd: string;
  capturedAt: number;
  firstDate: string;
  /** Pages (answer cycles) of the session. */
  cycles: number;
}

function collectPages(dir: string, relative: string[], out: { path: string; slug: string; mtime: number; size: number }[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collectPages(path, [...relative, entry.name], out);
    else if (entry.name.endsWith(".md")) {
      try {
        const header = statSync(path);
        out.push({ path, slug: `sessions/${[...relative, entry.name].join("/")}`.slice(0, -".md".length), mtime: Math.floor(header.mtimeMs), size: header.size });
      } catch {
        // Vanished while listing: not part of the list.
      }
    }
  }
}

function pageInfo(page: { path: string; slug: string; mtime: number; size: number }): PageInfo {
  const signature = `${page.mtime}:${page.size}`;
  const cached = pageCache.get(page.path);
  if (cached?.signature === signature) return cached;
  const front = sessionFrontmatter(readUtf8(page.path).slice(0, HEADER_CHARS));
  const sessionId = front.get("session_id") ?? page.slug;
  const header: PageInfo = { signature, sessionId, title: (front.get("title") ?? sessionId).replace(TOOL_PREFIX, ""), cwd: front.get("cwd") ?? "" };
  pageCache.set(page.path, header);
  return header;
}

/** Every stored session (pages grouped by session id) and gbrain's content folder; null when there is no content folder or no sessions folder yet. */
export function loadSessionRows(ctx: Ctx): { root: string; rows: SessionRow[] } | null {
  let root: string;
  try {
    root = contentRoot(ctx);
  } catch (error) {
    // No content folder yet: gbrain stored nothing, which is an empty list.
    if (error instanceof DockError && error.code === "worklog_no_content") return null;
    throw error;
  }
  const sessionsDir = join(root, "sessions");
  if (!isDirectory(sessionsDir)) return null;
  const pages: { path: string; slug: string; mtime: number; size: number }[] = [];
  collectPages(sessionsDir, [], pages);
  const today = localDate(ctx.now());
  const sessions = new Map<string, SessionRow>();
  for (const page of pages) {
    const header = pageInfo(page);
    const date = dateOfSlug(page.slug, today);
    const row = sessions.get(header.sessionId);
    if (!row) sessions.set(header.sessionId, { sessionId: header.sessionId, tool: page.slug.split("/")[1] ?? "", title: header.title, cwd: header.cwd, capturedAt: page.mtime, firstDate: date, cycles: 1 });
    else {
      row.cycles++;
      row.capturedAt = Math.max(row.capturedAt, page.mtime);
      if (date < row.firstDate) row.firstDate = date;
    }
  }
  return { root, rows: [...sessions.values()] };
}

/** The worklog page of each session, by "<date>/<id>" (the worklog slug without its prefix). */
export function worklogsOf(root: string): Map<string, WorklogEntry> {
  return new Map(listWorklogsIn(join(root, "worklog")).map((entry) => [`${entry.date}/${entry.id}`, entry]));
}

/** Where the worklog page of a session is (or would be). */
export function worklogKey(row: Pick<SessionRow, "sessionId" | "firstDate">): { date: string; id: string } {
  const [, date, id] = worklogSlug({ id: row.sessionId, firstDate: row.firstDate }).split("/");
  return { date, id };
}

/** The newest `limit` captured sessions and how many there are in all. */
export function listRecentCaptures(ctx: Ctx, limit: number): { items: CaptureItem[]; total: number } {
  const loaded = loadSessionRows(ctx);
  if (!loaded) return { items: [], total: 0 };
  const newest = [...loaded.rows].sort((a, b) => b.capturedAt - a.capturedAt).slice(0, Math.max(1, limit));
  const worklogs = worklogsOf(loaded.root);
  const origins = readWorklogOrigins(ctx);
  const items = newest.map((row): CaptureItem => {
    const { date, id } = worklogKey(row);
    const worklog = worklogs.get(`${date}/${id}`);
    return {
      sessionId: row.sessionId,
      capturedAt: new Date(row.capturedAt).toISOString(),
      tool: row.tool,
      title: row.title,
      cwd: row.cwd || null,
      isSummarized: worklog !== undefined,
      model: worklog?.model ?? null,
      isMadeByDock: worklog ? Object.hasOwn(origins, `${date}/${id}`) : null,
      worklog: worklog ? { date, id } : null,
    };
  });
  return { items, total: loaded.rows.length };
}
