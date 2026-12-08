// The read-only worklog view the web UI shows: list the worklog pages on disk and read one page's body.

import { readdirSync, statSync } from "node:fs";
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

function mtimeMillis(path: string): number {
  try {
    return Math.floor(statSync(path).mtimeMs);
  } catch {
    // Vanished between listing and sorting: sort it last within its date.
    return 0;
  }
}

/** Worklog pages on disk: newest date first, and within a date the most recently written first. */
export function listWorklogsIn(worklogDir: string): WorklogEntry[] {
  if (!isDirectory(worklogDir)) return [];
  const files: { date: string; id: string; path: string; mtime: number }[] = [];
  for (const date of readdirSync(worklogDir)) {
    const dateDir = join(worklogDir, date);
    if (!DATE.test(date) || !isDirectory(dateDir)) continue;
    for (const name of readdirSync(dateDir)) {
      const path = join(dateDir, name);
      const id = name.slice(0, -".md".length);
      if (name.endsWith(".md") && VIEW_ID.test(id) && isFile(path)) files.push({ date, id, path, mtime: mtimeMillis(path) });
    }
  }
  files.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.mtime - a.mtime));
  return files.map((file) => {
    const front = viewFrontmatter(readUtf8(file.path));
    return {
      date: file.date,
      id: file.id,
      title: (front.get("title") ?? file.id).replace(WORKLOG_PREFIX, ""),
      cwd: front.get("cwd") ?? null,
      model: front.get("summarized_by") ?? null,
    };
  });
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
