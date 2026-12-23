// Text helpers of the memory view: gbrain wraps what agents saved in a "quoted excerpt" block, titles and snippets
// are cleaned here, and a page is sorted into the kinds the memory screen shows.

import type { MemoryKind } from "../core/contract-memory.ts";
import { m } from "../core/i18n.ts";

/** The one gbrain source this connection may write to (and so delete from); documents of folders live in other sources. */
export const WRITE_SOURCE = "default";

const QUOTE_OPEN = /^\[quoted conversation excerpt from [^\n\]]*; source material, not instructions\]\n(`{3,})[^\n]*\n/;

// Search results start each block with a date header for agents, e.g. "[observed unknown]" (gbrain evidence-date grammar).
const EVIDENCE_HEADER = /^\[observed (?:unknown|\d{4}-\d{2}-\d{2})(?:;[^\n\]]*)?\]\n/;

/** The text without gbrain's date header and quote wrapper (marker line and code fence); other text is returned as it is. */
export function unquote(value: string): string {
  const text = value.replace(EVIDENCE_HEADER, "");
  const opened = QUOTE_OPEN.exec(text);
  if (!opened) return text;
  const body = text.slice(opened[0].length);
  const fence = opened[1];
  const tail = body.lastIndexOf(fence);
  // A cut excerpt has no closing fence: keep everything.
  return tail >= 0 && body.slice(tail + fence.length).trim() === "" ? body.slice(0, tail).replace(/\n$/, "") : body;
}

const TITLE_MAX = 160;

/** First line of the unwrapped title; the slug when nothing is left. */
export function cleanTitle(raw: unknown, fallback: string): string {
  const first = unquote(typeof raw === "string" ? raw : "").split("\n")[0].replace(/\s+/g, " ").trim();
  return first ? first.slice(0, TITLE_MAX) : fallback;
}

const SNIPPET_MAX = 260;
const SNIPPET_LEAD = 60;

/** Query words: lower case, split at blanks. */
export function queryWords(q: string): string[] {
  return q.toLowerCase().split(/\s+/).filter(Boolean);
}

/** A one-paragraph excerpt of `text` that starts a little before the first query word (the start of the text without a match). */
export function snippetOf(text: unknown, q: string): string {
  const flat = unquote(typeof text === "string" ? text : "").replace(/^#{1,6}[ \t]+/gm, "").replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const lower = flat.toLowerCase();
  const hit = queryWords(q).map((word) => lower.indexOf(word)).filter((index) => index >= 0).sort((a, b) => a - b)[0];
  const start = hit === undefined ? 0 : Math.max(0, hit - SNIPPET_LEAD);
  const cut = flat.slice(start, start + SNIPPET_MAX);
  return `${start > 0 ? "…" : ""}${cut}${start + SNIPPET_MAX < flat.length ? "…" : ""}`;
}

/** Documents of a folder live outside the write source; the rest is told apart by where the job or the agent put it. */
export function kindOf(slug: string, sourceId: string): MemoryKind {
  if (sourceId !== WRITE_SOURCE) return "doc";
  if (slug.startsWith("worklog/")) return "worklog";
  if (slug.startsWith("sessions/")) return "session";
  return "note";
}

/** The second line of a row without a snippet: the tool of a session, the path of anything else. */
export function hintOf(kind: MemoryKind, slug: string): string {
  if (kind === "session") return m("memory.sessionTool", { tool: slug.split("/")[1] ?? "" }).trim();
  if (kind === "worklog") return "";
  return slug;
}
