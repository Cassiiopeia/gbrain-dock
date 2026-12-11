// Helpers the session adapters share: the lines of a session file, the text of a message, folder listings.

import { readdirSync } from "node:fs";
import { join } from "node:path";

export type Entry = Record<string, unknown>;

export const MAX_LINE_CHARS = 2 * 1024 * 1024;
/** A line longer than this is parsed only when it is a user or assistant message (a tool result of this size is skipped). */
export const SMALL_LINE_CHARS = 32 * 1024;
export const PREFIX_CHARS = 600;
const YIELD_EVERY_CHARS = 4 * 1024 * 1024;
/** One text block is kept up to this length; the page keeps 8,000 (user) and 16,000 (assistant) characters of a turn, so nothing visible is lost. */
export const KEEP_TEXT_CHARS = 64 * 1024;

export const textOf = (candidate: unknown): string => (typeof candidate === "string" ? candidate : "");
export const isRecord = (candidate: unknown): candidate is Entry => candidate !== null && typeof candidate === "object" && !Array.isArray(candidate);

/** A line of the file: its text, or null (with its first characters) when it was longer than MAX_LINE_CHARS. */
export interface RawLine {
  text: string | null;
  prefix: string;
}

export async function* readLines(path: string): AsyncGenerator<RawLine> {
  const decoder = new TextDecoder("utf-8");
  let pending = "";
  let skipped: string | null = null;
  let isFirst = true;
  let sinceYield = 0;
  const finish = (line: string): RawLine => {
    const text = line.endsWith("\r") ? line.slice(0, -1) : line;
    return text.length > MAX_LINE_CHARS ? { text: null, prefix: text.slice(0, PREFIX_CHARS) } : { text, prefix: "" };
  };
  for await (const chunk of Bun.file(path).stream()) {
    let text = decoder.decode(chunk, { stream: true });
    if (isFirst && text.length) {
      text = text.replace(/^\uFEFF/, "");
      isFirst = false;
    }
    sinceYield += text.length;
    let start = 0;
    for (let nl = text.indexOf("\n", start); nl >= 0; nl = text.indexOf("\n", start)) {
      if (skipped !== null) {
        yield { text: null, prefix: skipped };
        skipped = null;
      } else {
        yield finish(pending + text.slice(start, nl));
      }
      pending = "";
      start = nl + 1;
    }
    if (skipped === null) {
      pending += text.slice(start);
      if (pending.length > MAX_LINE_CHARS) {
        skipped = pending.slice(0, PREFIX_CHARS);
        pending = "";
      }
    }
    if (sinceYield > YIELD_EVERY_CHARS) {
      sinceYield = 0;
      await Bun.sleep(0);
    }
  }
  pending += decoder.decode();
  if (skipped !== null) yield { text: null, prefix: skipped };
  else if (pending.trim()) yield finish(pending);
}

export function parseLine(line: string): Entry | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isRecord(parsed) ? parsed : null;
  } catch {
    // A line cut off by a crash or an editor: the rest of the file is still a conversation.
    return null;
  }
}

/** Text blocks of a message (a plain string counts as one block); tool results, thinking and images are left out. */
export function textBlocks(content: unknown): string {
  if (typeof content === "string") return content.slice(0, KEEP_TEXT_CHARS);
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is Entry => isRecord(block) && block.type === "text" && typeof block.text === "string")
    .map((block) => (block.text as string).slice(0, KEEP_TEXT_CHARS))
    .join("\n");
}

export function message(timestamp: string, role: "user" | "assistant", text: string): Entry {
  return { type: "message", timestamp, message: { role, content: [{ type: "text", text }] } };
}

/** The entries of a folder with whether each is a folder; an unreadable folder has none. */
export function listDir(dir: string): { name: string; isDirectory: boolean }[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() }));
  } catch {
    // Vanished or unreadable folder: it holds no sessions for us.
    return [];
  }
}

/** The .jsonl files one folder level below a sessions folder: <sessions>/<project folder>/<file>.jsonl; deeper sub-agent files are not sessions of their own. */
export function projectSessionFiles(sessionsDir: string): string[] {
  const files: string[] = [];
  for (const project of listDir(sessionsDir)) {
    if (!project.isDirectory) continue;
    const dir = join(sessionsDir, project.name);
    for (const entry of listDir(dir)) if (!entry.isDirectory && entry.name.toLowerCase().endsWith(".jsonl")) files.push(join(dir, entry.name));
  }
  return files;
}
