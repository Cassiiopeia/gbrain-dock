// Codex: <profile>/sessions/<year>/<month>/<day>/rollout-<start time>-<session id>.jsonl, in ~/.codex and the ~/.codex-* profiles next to it.

import { join } from "node:path";
import { readdirSync } from "node:fs";
import type { SessionInfo } from "../backfill-page.ts";
import { type Entry, isRecord, KEEP_TEXT_CHARS, listDir, message, parseLine, readLines, textOf, textBlocks } from "./reading.ts";
import type { BackfillSource, SessionRef } from "./types.ts";

/** User turns of Codex that are context the tool put in (environment, instructions), not the user's words. */
const CODEX_CONTEXT_TEXT = /^\s*(?:<(?:environment_context|user_instructions|INSTRUCTIONS|permissions instructions|turn_aborted)\b|# AGENTS\.md instructions)/;

async function parseCodex(ref: SessionRef): Promise<SessionInfo> {
  let payload: Entry = {};
  const events: Entry[] = [];
  const items: Entry[] = [];
  for await (const raw of readLines(ref.path)) {
    const line = raw.text;
    if (line === null) continue;
    const isMeta = line.includes('"type":"session_meta"');
    const isEvent = !isMeta && line.includes('"type":"event_msg"') && (line.includes('"type":"user_message"') || line.includes('"type":"agent_message"'));
    const isItem = !isMeta && !isEvent && line.includes('"type":"response_item"') && line.includes('"type":"message"');
    if (!isMeta && !isEvent && !isItem) continue;
    const entry = parseLine(line);
    if (!entry || !isRecord(entry.payload)) continue;
    const timestamp = textOf(entry.timestamp);
    const type = entry.payload.type;
    if (entry.type === "session_meta") {
      if (!Object.keys(payload).length) payload = entry.payload;
    } else if (entry.type === "event_msg" && (type === "user_message" || type === "agent_message")) {
      const text = textOf(entry.payload.message).slice(0, KEEP_TEXT_CHARS);
      if (text.trim()) events.push(message(timestamp, type === "user_message" ? "user" : "assistant", text));
    } else if (entry.type === "response_item" && type === "message" && (entry.payload.role === "user" || entry.payload.role === "assistant")) {
      const role = entry.payload.role as "user" | "assistant";
      const content = Array.isArray(entry.payload.content) ? entry.payload.content.map((block) => (isRecord(block) ? { ...block, type: "text" } : block)) : [];
      const text = textBlocks(content);
      if (text.trim() && !(role === "user" && CODEX_CONTEXT_TEXT.test(text))) items.push(message(timestamp, role, text));
    }
  }
  // The event stream holds exactly what the user typed and the agent said; older rollouts only have the response items.
  return { sessionId: ref.sessionId, startedAt: textOf(payload.timestamp) || ref.startedAt, cwd: textOf(payload.cwd), name: "", entries: events.length ? events : items };
}

function rolloutFiles(sessionsDir: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of listDir(dir)) {
      const path = join(dir, entry.name);
      if (entry.isDirectory) walk(path);
      else if (/^rollout-.*\.jsonl$/i.test(entry.name)) files.push(path);
    }
  };
  walk(sessionsDir);
  return files;
}

export const codexSource: BackfillSource = {
  id: "codex",
  label: "Codex",
  harnessId: "codex",
  profile: (root) => ({ slugTool: "codex", folder: root, sessionsDir: join(root, "sessions") }),
  // The harness connection knows only ~/.codex; the profiles next to it are found by name.
  extraProfileFolders(home) {
    try {
      return readdirSync(home)
        .filter((name) => /^\.codex-/i.test(name))
        .sort()
        .map((name) => join(home, name));
    } catch {
      // Home not listable: only the folders the harness detection found are used.
      return [];
    }
  },
  sessionFiles: rolloutFiles,
  scanHead(lines) {
    const entry = parseLine(lines[0] ?? "");
    const payload = entry?.type === "session_meta" && isRecord(entry.payload) ? entry.payload : null;
    return { sessionId: textOf(payload?.id), startedAt: textOf(payload?.timestamp) || textOf(entry?.timestamp) };
  },
  headNeedsSessionId: true,
  sessionId: (fromHead, fileName) => fromHead || fileName.replace(/^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-/, ""),
  parse: parseCodex,
};
