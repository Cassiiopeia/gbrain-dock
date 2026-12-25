// Antigravity CLI (agy): <profile>/antigravity-cli/brain/<conversation id>/.system_generated/logs/transcript.jsonl
// (transcript_full.jsonl next to it keeps the fields the short file truncates), in ~/.gemini and the ~/.gemini-* profiles.
// Titles and working folders come from antigravity-cli/conversation_summaries.db. Google does not document the format,
// so a line of another shape is skipped and counted. The IDE's own folders are not read.

import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SessionInfo } from "../backfill-page.ts";
import { type Entry, isRecord, KEEP_TEXT_CHARS, listDir, message, parseLine, readLines, textOf } from "./reading.ts";
import type { BackfillSource, SessionRef } from "./types.ts";

const LOG_FOLDERS = [".system_generated", "logs"] as const;
const TRANSCRIPT_FILES = ["transcript_full.jsonl", "transcript.jsonl"] as const;
/** The words the user typed, inside the wrapper the tool puts around them. */
const USER_REQUEST = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/;

/** brain/<conversation id>/.system_generated/logs/<file>: the conversation folder of a transcript path. */
const conversationFolder = (path: string) => dirname(dirname(dirname(path)));

function transcriptFiles(sessionsDir: string): string[] {
  return listDir(sessionsDir)
    .filter((entry) => entry.isDirectory)
    .flatMap((entry) => {
      const logs = join(sessionsDir, entry.name, ...LOG_FOLDERS);
      const found = TRANSCRIPT_FILES.map((name) => join(logs, name)).find((path) => existsSync(path));
      return found ? [found] : [];
    });
}

/** Title and first working folder of a conversation; empty when the database cannot be read (the transcript is enough). */
function summaryOf(path: string, sessionId: string): { name: string; cwd: string } {
  const file = join(dirname(dirname(conversationFolder(path))), "conversation_summaries.db");
  if (!existsSync(file)) return { name: "", cwd: "" };
  try {
    const database = new Database(file, { readonly: true });
    try {
      const row = database.query("SELECT title, workspace_uris FROM conversation_summaries WHERE conversation_id = ?").get(sessionId) as Entry | null;
      const uri = textOf(row?.workspace_uris).match(/file:\/\/[^"',\]\s]+/)?.[0];
      return { name: textOf(row?.title), cwd: uri ? fileURLToPath(uri) : "" };
    } finally {
      database.close();
    }
  } catch {
    // Locked, another layout or a URI that is no path: the page goes without title and folder.
    return { name: "", cwd: "" };
  }
}

/** A line of the known shape: who wrote it, what kind it is, and text where there is content. */
const isKnownLine = (entry: Entry | null): entry is Entry =>
  entry !== null && typeof entry.source === "string" && typeof entry.type === "string" && (entry.content === undefined || typeof entry.content === "string");

async function parseAntigravity(ref: SessionRef): Promise<SessionInfo> {
  const turns: Entry[] = [];
  let skippedLines = 0;
  for await (const raw of readLines(ref.path)) {
    if (raw.text !== null && !raw.text.trim()) continue;
    const entry = raw.text === null ? null : parseLine(raw.text);
    if (!isKnownLine(entry)) {
      skippedLines++;
      continue;
    }
    const isUser = entry.source === "USER_EXPLICIT" && entry.type === "USER_INPUT";
    // Tool results, system notes and thinking are not part of the conversation.
    if (!isUser && !(entry.source === "MODEL" && entry.type === "PLANNER_RESPONSE")) continue;
    const content = textOf(entry.content);
    const text = (isUser ? (content.match(USER_REQUEST)?.[1] ?? content) : content).trim().slice(0, KEEP_TEXT_CHARS);
    if (text) turns.push(message(textOf(entry.created_at), isUser ? "user" : "assistant", text));
  }
  return { sessionId: ref.sessionId, startedAt: ref.startedAt, ...summaryOf(ref.path, ref.sessionId), entries: turns, skippedLines };
}

export const antigravitySource: BackfillSource = {
  id: "antigravity",
  label: "Antigravity",
  harnessId: "antigravity",
  // Only read on request: automatic saving does not watch it.
  isImportOnly: true,
  profile: (root) => ({ slugTool: "antigravity", folder: root, sessionsDir: join(root, "antigravity-cli", "brain") }),
  // A CLI-only install has none of the marks the harness detection looks for.
  extraProfileFolders(home) {
    try {
      return readdirSync(home)
        .filter((name) => /^\.gemini(-.*)?$/i.test(name))
        .sort()
        .map((name) => join(home, name));
    } catch {
      // Home not listable: only the folders the harness detection found are used.
      return [];
    }
  },
  sessionFiles: transcriptFiles,
  scanHead(lines) {
    return { sessionId: "", startedAt: textOf(parseLine(lines[0] ?? "")?.created_at) };
  },
  headNeedsSessionId: false,
  // Every file is called transcript*.jsonl: the conversation folder carries the id.
  sessionId: (_fromHead, _fileName, path) => basename(conversationFolder(path)),
  parse: parseAntigravity,
};
