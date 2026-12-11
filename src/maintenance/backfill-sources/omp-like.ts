// The session files omp and pi share (they differ only in the profile folder): one entry tree per file, a header line first.

import { basename, dirname, join } from "node:path";
import type { SessionInfo } from "../backfill-page.ts";
import { type Entry, isRecord, KEEP_TEXT_CHARS, message, parseLine, PREFIX_CHARS, projectSessionFiles, readLines, SMALL_LINE_CHARS, textOf, textBlocks } from "./reading.ts";
import type { BackfillSource, SessionRef } from "./types.ts";

const ID_AT = /"id":"([^"]*)","parentId":(null|"[^"]*")/;
const TYPE_AT = /^\{"type":"([^"]*)"/;
const ROLE_AT = /"role":"(user|assistant)"/;

/** A copy of a short piece of a long line: a substring keeps the whole (megabytes long) line in memory for as long as it lives. */
const own = (text: string | undefined): string => (text === undefined ? "" : Array.from(text).join(""));

/** A node of the entry tree of an omp or pi file: only what finding the last branch needs, plus the text of a conversation turn. */
interface Node {
  id: string;
  parentId: string | null;
  turn: Entry | null;
}

/** omp and pi: the entries of the branch the session ended on (every entry names its parent), as the live capture saves them. */
export async function parseOmpLike(ref: SessionRef): Promise<SessionInfo> {
  const nodes = new Map<string, Node>();
  let last: Node | undefined;
  let header: Entry | undefined;
  let name = "";
  for await (const raw of readLines(ref.path)) {
    const sample = raw.text ?? raw.prefix;
    const type = TYPE_AT.exec(sample)?.[1] ?? "";
    const link = ID_AT.exec(sample.slice(0, PREFIX_CHARS));
    let entry: Entry | null = null;
    if (raw.text !== null && (raw.text.length <= SMALL_LINE_CHARS || (type === "message" && ROLE_AT.test(raw.text.slice(0, PREFIX_CHARS))))) entry = parseLine(raw.text);
    if (entry?.type === "session" && !header) header = entry;
    else if (entry?.type === "title" && textOf(entry.title)) name = textOf(entry.title);
    else if (entry?.type === "title_change" && textOf(entry.title)) name = textOf(entry.title);
    else if (entry?.type === "session_info" && textOf(entry.name)) name = textOf(entry.name);
    const id = textOf(entry?.id) || own(link?.[1]);
    if (!id) continue;
    const parentId = entry ? (typeof entry.parentId === "string" ? entry.parentId : null) : link?.[2] === "null" ? null : own(link?.[2]?.slice(1, -1));
    let turn: Entry | null = null;
    if (entry?.type === "message" && isRecord(entry.message) && (entry.message.role === "user" || entry.message.role === "assistant")) {
      const text = textBlocks(entry.message.content);
      if (text) turn = message(textOf(entry.timestamp), entry.message.role, text);
    }
    last = { id, parentId, turn };
    nodes.set(id, last);
  }
  const branch: Entry[] = [];
  const seen = new Set<string>();
  for (let node = last; node && !seen.has(node.id); node = node.parentId === null ? undefined : nodes.get(node.parentId)) {
    seen.add(node.id);
    if (node.turn) branch.push(node.turn);
  }
  return { sessionId: ref.sessionId, startedAt: textOf(header?.timestamp) || ref.startedAt, cwd: textOf(header?.cwd), name, entries: branch.reverse() };
}

/** The profile folder name without the leading dot, kept as it is: the tool name the extension puts in its slugs. */
function liveToolName(agentDir: string, fallback: string): string {
  return basename(dirname(agentDir)).replace(/^\./, "") || fallback;
}

/** omp and pi differ only in their names; the profile folder is ~/.<name>/agent. */
export function ompLikeSource(id: BackfillSource["id"], label: string): BackfillSource {
  return {
    id,
    label,
    harnessId: id,
    profile: (root) => ({
      slugTool: liveToolName(root, id),
      folder: basename(root).toLowerCase() === "agent" ? dirname(root) : root,
      sessionsDir: join(root, "sessions"),
    }),
    sessionFiles: projectSessionFiles,
    scanHead(lines) {
      for (const line of lines) {
        const entry = line.startsWith('{"type":"session"') ? parseLine(line) : null;
        if (entry?.type === "session") return { sessionId: textOf(entry.id), startedAt: textOf(entry.timestamp) };
      }
      return { sessionId: "", startedAt: "" };
    },
    headNeedsSessionId: true,
    // File name: "<start time>_<session id>.jsonl".
    sessionId: (fromHead, fileName) => fromHead || fileName.slice(fileName.indexOf("_") + 1),
    parse: parseOmpLike,
  };
}
