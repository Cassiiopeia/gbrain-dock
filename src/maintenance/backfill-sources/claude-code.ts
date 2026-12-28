// Claude Code: <profile>/projects/<project>/<session id>.jsonl.

import { join } from "node:path";
import type { SessionInfo } from "../backfill-page.ts";
import { type Entry, isRecord, message, parseLine, projectSessionFiles, readLines, textOf, textBlocks } from "./reading.ts";
import type { BackfillSource, SessionRef } from "./types.ts";

/** User turns of Claude Code that the tool itself wrote (slash commands and their output), not something the user typed. */
const CLAUDE_COMMAND_TEXT = /^\s*<(?:command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat)>/;

const CLAUDE_NO_ANSWER = "No response requested.";

async function parseClaude(ref: SessionRef): Promise<SessionInfo> {
  const out: Entry[] = [];
  let cwd = "";
  let name = "";
  for await (const raw of readLines(ref.path)) {
    const line = raw.text;
    if (line === null) continue;
    const isTitle = line.includes('"type":"ai-title"') || line.includes('"type":"custom-title"');
    const isTurn = !isTitle && (line.includes('"type":"user"') || line.includes('"type":"assistant"')) && (line.includes('"type":"text"') || line.includes('"content":"'));
    if (!isTitle && !isTurn) continue;
    const entry = parseLine(line);
    if (!entry) continue;
    if (!cwd && textOf(entry.cwd)) cwd = textOf(entry.cwd);
    if (entry.type === "ai-title" && textOf(entry.aiTitle)) name = textOf(entry.aiTitle);
    else if (entry.type === "custom-title" && textOf(entry.customTitle)) name = textOf(entry.customTitle);
    if (entry.isSidechain === true || !isRecord(entry.message)) continue;
    const timestamp = textOf(entry.timestamp);
    if (entry.type === "user") {
      if (entry.isMeta === true || entry.isCompactSummary === true) continue;
      const text = textBlocks(entry.message.content);
      if (text.trim() && !CLAUDE_COMMAND_TEXT.test(text)) out.push(message(timestamp, "user", text));
    } else if (entry.type === "assistant") {
      const text = textBlocks(entry.message.content);
      // Claude Code's own filler for a question cut off before its answer: the question stays, with no answer
      if (entry.message.model === "<synthetic>" && text.trim() === CLAUDE_NO_ANSWER) out.push({ ...message(timestamp, "assistant", ""), isUnanswered: true });
      else if (text.trim()) out.push(message(timestamp, "assistant", text));
    }
  }
  return { sessionId: ref.sessionId, startedAt: ref.startedAt, cwd, name, entries: out };
}

export const claudeCodeSource: BackfillSource = {
  id: "claude-code",
  label: "Claude Code",
  harnessId: "claude-code",
  profile: (root) => ({ slugTool: "claude-code", folder: root, sessionsDir: join(root, "projects") }),
  sessionFiles: projectSessionFiles,
  scanHead(lines) {
    for (const line of lines) {
      // Only lines that can hold the time are parsed: some lines of a Claude Code file are megabytes of snapshots.
      const at = line.length < 262_144 ? line.indexOf('"timestamp":"') : -1;
      const entry = at >= 0 ? parseLine(line) : null;
      if (entry && !Number.isNaN(Date.parse(textOf(entry.timestamp)))) return { sessionId: "", startedAt: textOf(entry.timestamp) };
    }
    return { sessionId: "", startedAt: "" };
  },
  headNeedsSessionId: false,
  // The session id is the file name.
  sessionId: (_fromHead, fileName) => fileName,
  parse: parseClaude,
};
