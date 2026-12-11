// The read-only worklog view the web UI shows: list the worklog pages on disk and read one page's body.

import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import type { WorklogEntry } from "../core/contract.ts";
import { MESSAGES } from "../core/i18n.ts";
import { contentRoot, DATE, isDirectory, isFile, JAVA_DOT, JAVA_LINE_END, JAVA_LINE_START, JAVA_WS, readUtf8 } from "./worklog-files.ts";

const VIEW_FIELD = () => new RegExp(`${JAVA_LINE_START}(title|cwd|summarized_by):${JAVA_WS}*(${JAVA_DOT}*?)${JAVA_WS}*${JAVA_LINE_END}`, "g");
const VIEW_ID = /^[a-z0-9]{1,12}$/;
/** "[Work] " and its translations: the title tag of a worklog page in any language GBrain-Dock writes. */
const WORKLOG_PREFIX = new RegExp(`^\\[(?:${Object.values(MESSAGES).map((strings) => strings["worklog.tag"]).filter(Boolean).map(escapeRegExp).join("|")})\\]${JAVA_WS}*`);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** View-side front matter: title, cwd, summarized_by, with YAML quotes undone ('' is one '). */
function viewFrontmatter(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  const end = text.startsWith("---") ? text.indexOf("\n---", 3) : -1;
  if (end < 0) return fields;
  for (const m of text.slice(0, end).matchAll(VIEW_FIELD())) if (!fields.has(m[1])) fields.set(m[1], unquote(m[2]));
  return fields;
}

function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return value;
}

function viewBody(text: string): string {
  const end = text.startsWith("---") ? text.indexOf("\n---", 3) : -1;
  if (end < 0) return text;
  const next = text.indexOf("\n", end + 1);
  return next < 0 ? "" : text.slice(next + 1).replace(new RegExp(`^${JAVA_WS}+`), "");
}

/** The list only needs the front matter: read this much of a page, and the whole page only when the header is longer. */
const HEADER_BYTES = 4096;

/** Entries by file; a page that has the same modification time and size is not read again. */
const entryCache = new Map<string, { signature: string; entry: WorklogEntry }>();

function readHeader(path: string, size: number): string {
  if (size <= HEADER_BYTES) return readUtf8(path);
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const read = readSync(fd, buffer, 0, HEADER_BYTES, 0);
    const head = buffer.toString("utf8", 0, read);
    return head.startsWith("---") && head.indexOf("\n---", 3) < 0 ? readUtf8(path) : head;
  } finally {
    closeSync(fd);
  }
}

function entryOf(date: string, id: string, path: string, size: number, signature: string): WorklogEntry {
  const cached = entryCache.get(path);
  if (cached?.signature === signature) return cached.entry;
  const front = viewFrontmatter(readHeader(path, size));
  const entry: WorklogEntry = {
    date,
    id,
    title: (front.get("title") ?? id).replace(WORKLOG_PREFIX, ""),
    cwd: front.get("cwd") ?? null,
    model: front.get("summarized_by") ?? null,
  };
  entryCache.set(path, { signature, entry });
  return entry;
}

/** Worklog pages on disk: newest date first, and within a date the most recently written first. */
export function listWorklogsIn(worklogDir: string): WorklogEntry[] {
  if (!isDirectory(worklogDir)) return [];
  const files: { date: string; id: string; path: string; mtime: number; size: number }[] = [];
  for (const date of readdirSync(worklogDir)) {
    const dateDir = join(worklogDir, date);
    if (!DATE.test(date) || !isDirectory(dateDir)) continue;
    for (const name of readdirSync(dateDir)) {
      const id = name.slice(0, -".md".length);
      if (!name.endsWith(".md") || !VIEW_ID.test(id)) continue;
      const path = join(dateDir, name);
      try {
        const info = statSync(path);
        if (info.isFile()) files.push({ date, id, path, mtime: Math.floor(info.mtimeMs), size: info.size });
      } catch {
        // Vanished between listing and reading: not listed.
      }
    }
  }
  files.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.mtime - a.mtime));
  return files.map((file) => entryOf(file.date, file.id, file.path, file.size, `${file.mtime}:${file.size}`));
}

/** Markdown body of one worklog page; null for a malformed date/id or a missing page. */
export function readWorklogIn(worklogDir: string, date: string, id: string): string | null {
  if (typeof date !== "string" || typeof id !== "string" || !DATE.test(date) || !VIEW_ID.test(id)) return null;
  const file = join(worklogDir, date, `${id}.md`);
  if (!isFile(file)) return null;
  return viewBody(readUtf8(file));
}

export function listWorklogs(ctx: Ctx): WorklogEntry[] {
  return listWorklogsIn(join(contentRoot(ctx), "worklog"));
}

export function readWorklog(ctx: Ctx, date: string, id: string): string | null {
  return readWorklogIn(join(contentRoot(ctx), "worklog"), date, id);
}
