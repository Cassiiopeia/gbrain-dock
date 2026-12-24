// Session -> summary -> worklog job, ported from the Java maintenance service so the results are identical:
// same slugs and page text; worklog-state.json keeps a text hash plus the summary layout version (an older layout summarizes again).
// Raw sessions are read from gbrain's default source folder on disk; pages are written and deleted through MCP.
// Disk helpers are in worklog-files.ts; the read-only worklog view (list and read) for the web UI is in worklog-view.ts.

import { LANGUAGES, m } from "../core/i18n.ts";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import type { SummarizeProgress } from "../core/maintenance-progress.ts";
import { errorMessage } from "../core/errors.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import type { McpClient } from "./mcp-client.ts";
import type { Summarizer } from "./summarizer.ts";
import { contentRoot, DATE, isDirectory, isFile, JAVA_DOT, JAVA_LINE_END, JAVA_LINE_START, JAVA_WS, readUtf8 } from "./worklog-files.ts";

export { contentRoot } from "./worklog-files.ts";

/** Reason text of a failure of removing an old raw page; core/failure-reason.ts classifies it by this prefix. */
export const RETENTION_REASON_PREFIX = "retention cleanup:";
/** Start of a run issue line that names a failed session. */
export const WORKLOG_FAILURE_PREFIX = (): string => m("runner.03");

/** A stored summary line under the prefix of the language on screen, whatever language its run was in. */
export function inCurrentLanguage(issue: string): string {
  const stored = LANGUAGES.map(({ id }) => m("runner.03", undefined, id)).find((prefix) => issue.startsWith(prefix));
  return stored ? `${WORKLOG_FAILURE_PREFIX()}${issue.slice(stored.length)}` : issue;
}
export { listWorklogs, listWorklogsIn, readWorklog, readWorklogIn } from "./worklog-view.ts";

export interface WorklogResult {
  summarized: number;
  /** Unchanged since the last summary, or the session page is gone from gbrain. */
  unchanged: number;
  /** Sessions whose raw pages were deleted after the retention period. */
  pruned: number;
  failures: string[];
  text: string;
}

export interface WorklogDeps {
  mcp: McpClient;
  summarize: Summarizer;
  log?: (line: string) => void;
  progress?: (text: string) => void;
  /** Updated as each session is handled; the runner shows it in GET /maintenance/progress. */
  track?: SummarizeProgress;
  /** Called with the sessions handled so far and the total: once before the first session, then after each one. */
  handled?: (done: number, total: number) => void;
  /** True once the user stopped the run: the loop ends after the session being handled. */
  shouldStop?: () => boolean;
  /** A manual run tries sessions the job gave up on again. */
  retryGivenUp?: boolean;
  /** Only these sessions (a retry of the failed ones); every session when omitted. */
  onlyIds?: ReadonlySet<string>;
  /** Sessions with the most recent day first (the background summary: new work is summarized before an old backlog). */
  newestFirst?: boolean;
}

const SESSION_FIELD = () =>
  new RegExp(`${JAVA_LINE_START}(session_id|title|cwd|date):${JAVA_WS}*['"]?(${JAVA_DOT}*?)['"]?${JAVA_WS}*${JAVA_LINE_END}`, "g");
const TOOL_PREFIX = new RegExp(`^\\[[^\\]]+\\]${JAVA_WS}*`);

export function worklogStatePath(ctx: Ctx): string {
  return join(ctx.stateDir, "worklog-state.json");
}

/** Front matter fields the job needs (first occurrence wins), matched on the raw header text. */
export function sessionFrontmatter(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  if (!text.startsWith("---")) return fields;
  const end = text.indexOf("\n---", 3);
  const header = end > 0 ? text.slice(0, end) : "";
  for (const m of header.matchAll(SESSION_FIELD())) if (!fields.has(m[1])) fields.set(m[1], m[2]);
  // A long value is stored as a YAML block scalar (">-" and the indented lines below it); the match above only saw the indicator.
  const lines = header.split("\n");
  for (const [key, value] of fields) {
    if (!/^[>|][+-]?$/.test(value)) continue;
    const at = lines.findIndex((line) => line.startsWith(`${key}:`));
    const folded: string[] = [];
    for (let i = at + 1; at >= 0 && i < lines.length && /^\s+\S/.test(lines[i]); i++) folded.push(lines[i].trim());
    fields.set(key, folded.join(" "));
  }
  return fields;
}

/** Page text after the front matter's closing line (the whole text when there is none). */
export function sessionBody(text: string): string {
  if (!text.startsWith("---")) return text;
  const end = text.indexOf("\n---", 3);
  return end < 0 ? text : text.slice(text.indexOf("\n", end + 1) + 1);
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

export function localDate(date: Date): string {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function minusDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d - days);
  date.setFullYear(y, m - 1, d - days);
  return localDate(date);
}

/** LocalDate.parse (ISO, strict): an impossible date such as 2026-02-30 is an error, as in Java. */
function parseIsoDate(text: string): string {
  const [y, m, d] = text.split("-").map(Number);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (m < 1 || m > 12 || d < 1 || d > days[m - 1]) throw new Error(`Text '${text}' could not be parsed`);
  return text;
}

/** Date of sessions/<tool>/<yyyy-MM-dd>/...; today when there is none (so it is never pruned early). */
export function dateOfSlug(slug: string, today: string): string {
  for (const part of slug.split("/")) if (DATE.test(part)) return parseIsoDate(part);
  return today;
}

/** One session (possibly several files: older extensions wrote one page per answer). */
export interface SessionDoc {
  id: string;
  title: string;
  cwd: string;
  slugs: string[];
  transcript: string;
  firstDate: string;
  lastDate: string;
}

export function sessionRepo(cwd: string): string {
  const trimmed = cwd.replace(/[\\/]+$/, "");
  return trimmed === "" ? "unknown" : trimmed.slice(Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/")) + 1);
}

/** worklog/<session start date>/<first 12 alphanumerics of the session id> */
export function worklogSlug(session: Pick<SessionDoc, "id" | "firstDate">): string {
  const sid = session.id.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return `worklog/${session.firstDate}/${sid === "" ? "unknown" : sid.slice(0, 12)}`;
}

/** Java Path ordering: WindowsPath compares chars case-insensitively (per-char upper case), UnixPath compares bytes. */
function comparePaths(a: string, b: string): number {
  if (process.platform !== "win32") return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  const min = Math.min(a.length, b.length);
  for (let i = 0; i < min; i++) {
    let c1 = a.charCodeAt(i);
    let c2 = b.charCodeAt(i);
    if (c1 !== c2) {
      c1 = upperChar(c1);
      c2 = upperChar(c2);
      if (c1 !== c2) return c1 - c2;
    }
  }
  return a.length - b.length;
}

function upperChar(code: number): number {
  const upper = String.fromCharCode(code).toUpperCase();
  return upper.length === 1 ? upper.charCodeAt(0) : code;
}

/** Relative paths (with the platform separator) of every *.md under dir. */
function walkMarkdown(dir: string, rel: string, out: string[]): void {
  const sep = process.platform === "win32" ? "\\" : "/";
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const relPath = rel === "" ? entry.name : `${rel}${sep}${entry.name}`;
    if (entry.isDirectory()) walkMarkdown(full, relPath, out);
    else if (entry.name.endsWith(".md") && isFile(full)) out.push(relPath);
  }
}

/** Page files (relative to sessions/, platform separator) grouped by session id, files joined in path order, sessions ordered by id. */
function groupSessionFiles(sessionsDir: string, files: string[], today: string): SessionDoc[] {
  files.sort(comparePaths);
  const sessions = new Map<string, SessionDoc>();
  for (const rel of files) {
    const text = readUtf8(join(sessionsDir, rel));
    const front = sessionFrontmatter(text);
    const slug = `sessions/${rel.replace(/\\/g, "/")}`.slice(0, -".md".length);
    const id = front.get("session_id") ?? slug;
    let session = sessions.get(id);
    if (!session) {
      session = {
        id,
        title: (front.get("title") ?? id).replace(TOOL_PREFIX, ""),
        cwd: front.get("cwd") ?? "",
        slugs: [],
        transcript: "",
        firstDate: "",
        lastDate: "",
      };
      sessions.set(id, session);
    }
    const date = dateOfSlug(slug, today);
    session.slugs.push(slug);
    session.transcript += sessionBody(text) + "\n\n";
    session.firstDate = session.firstDate === "" || date < session.firstDate ? date : session.firstDate;
    session.lastDate = session.lastDate === "" || date > session.lastDate ? date : session.lastDate;
  }
  return [...sessions.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** sessions/**.md grouped by session id, files joined in path order, sessions ordered by id. */
export function readSessions(root: string, today: string): SessionDoc[] {
  const sessionsDir = join(root, "sessions");
  if (!isDirectory(sessionsDir)) return [];
  const files: string[] = [];
  walkMarkdown(sessionsDir, "", files);
  return groupSessionFiles(sessionsDir, files, today);
}

/** One stored session read from its own page slugs (sessions/<tool>/<date>/<file>): the same result as readSessions for it, without walking every folder. */
export function readSessionPages(root: string, slugs: readonly string[], today: string): SessionDoc | null {
  const separator = process.platform === "win32" ? "\\" : "/";
  const files = slugs.map((slug) => `${slug.slice("sessions/".length)}.md`.replace(/\//g, separator));
  return groupSessionFiles(join(root, "sessions"), files, today)[0] ?? null;
}

/** Jackson's writeValueAsString for a string: escapes " \ and control chars (\\uXXXX upper-case hex); non-ASCII stays raw. */
export function jacksonQuote(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x22) out += '\\"';
    else if (c === 0x5c) out += "\\\\";
    else if (c < 0x20) {
      const short: Record<number, string> = { 0x08: "\\b", 0x09: "\\t", 0x0a: "\\n", 0x0c: "\\f", 0x0d: "\\r" };
      out += short[c] ?? `\\u00${c.toString(16).toUpperCase().padStart(2, "0")}`;
    } else out += value[i];
  }
  return out + '"';
}

/** The worklog page exactly as the Java service wrote it. */
export function renderWorklogPage(session: SessionDoc, summary: string, model: string): string {
  return (
    "---\n" +
    `title: ${jacksonQuote(`[${m("worklog.tag")}] ` + session.title)}\n` +
    "type: note\n" +
    `tags: ["worklog", ${jacksonQuote("repo:" + sessionRepo(session.cwd))}]\n` +
    `session_id: ${jacksonQuote(session.id)}\n` +
    `cwd: ${jacksonQuote(session.cwd)}\n` +
    `date: ${session.firstDate}\n` +
    `summarized_by: ${model}\n` +
    "---\n\n" +
    `# [${m("worklog.tag")}] ${session.title}\n\n` +
    `- ${m("worklog.cwd")}: ${session.cwd}\n` +
    `- ${m("worklog.source")}: ${session.slugs.join(", ")}\n\n` +
    summary +
    "\n"
  );
}

/** Longer transcripts keep only their (most recent) tail. */
export function truncateTranscript(transcript: string, max: number): string {
  return transcript.length <= max ? transcript : `${m("worklog.truncated")}\n` + transcript.slice(transcript.length - max);
}

export function readWorklogState(ctx: Ctx): Map<string, string> {
  const state = new Map<string, string>();
  const path = worklogStatePath(ctx);
  if (!isFile(path)) return state;
  const text = readUtf8(path).replace(/^﻿/, "");
  if (text.trim() === "") return state;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    // Never overwrite a state file we cannot read: that would re-summarize every session.
    throw new DockError("worklog_state_invalid", `${path}: ${errorMessage(e)}`);
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    for (const [key, value] of Object.entries(parsed)) {
      if (value === null || value === undefined) state.set(key, "null");
      else state.set(key, typeof value === "object" ? "" : String(value));
    }
  }
  return state;
}

/** Jackson default pretty printer: `"key" : "value"`, two-space indent, platform line separator, no final newline. */
export function formatWorklogState(state: Map<string, string>): string {
  const eol = process.platform === "win32" ? "\r\n" : "\n";
  if (state.size === 0) return "{ }";
  const entries = [...state].map(([key, value]) => `  ${jacksonQuote(key)} : ${jacksonQuote(value)}`);
  return `{${eol}${entries.join(`,${eol}`)}${eol}}`;
}

export function writeWorklogState(ctx: Ctx, state: Map<string, string>): void {
  writeTextAtomic(worklogStatePath(ctx), formatWorklogState(state));
}

export function worklogResultText(r: { summarized: number; unchanged: number; pruned: number }): string {
  return m("worklog.result", { summarized: r.summarized, unchanged: r.unchanged, pruned: r.pruned });
}

export { runWorklog } from "./worklog-run.ts";
