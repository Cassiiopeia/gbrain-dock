// Sessions that are no conversation of a person (runs a tool started itself, greeting-only, empty): the rules, the page of a
// session, the import of Claude Code and Codex files and the summaries. Cases 1 to 3 of the issue (case 4: session-cleanup.test.ts).

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderExtension } from "../src/harness/omp-render.ts";
import { sessionCore, type SessionInfo } from "../src/maintenance/backfill-page.ts";
import { claudeCodeSource } from "../src/maintenance/backfill-sources/claude-code.ts";
import { codexSource } from "../src/maintenance/backfill-sources/codex.ts";
import type { SessionRef } from "../src/maintenance/backfill-sources/index.ts";
import { HEADINGS, worklogPrompt } from "../src/maintenance/summarizer.ts";
import { runWorklog } from "../src/maintenance/worklog.ts";
import { AT as at, FACT_PROMPT, REAL_CWD, SCRATCH_CWD, fakeMcp, seedStoredSessions, session, turn, withSkip } from "./session-fixtures.ts";

describe("the rules", () => {
  const { sessionSkipReason } = sessionCore(withSkip(true));

  test.each([
    ["tool scratch folder (macOS temp)", SCRATCH_CWD, ["How are you?"], "tool-folder"],
    ["tool scratch folder (Windows, JSON-escaped, trailing slash)", "C:\\\\Users\\\\dev\\\\AppData\\\\Local\\\\Temp\\\\claude-cwd-12\\\\", ["real question here"], "tool-folder"],
    ["fact extraction instruction in a temp folder", "/tmp/run-1", [FACT_PROMPT], "tool-instruction"],
    ["title instruction in a temp folder", "/private/tmp/run-2", ["Generate a concise title for this conversation: ..."], "tool-instruction"],
    ["the same instruction in a normal folder is a person's request", REAL_CWD, [FACT_PROMPT], null],
    ["greeting only", REAL_CWD, ["hi"], "greeting-only"],
    ["several greetings", REAL_CWD, ["Hello!", "thanks."], "greeting-only"],
    ["greeting in Korean", REAL_CWD, ["안녕하세요"], "greeting-only"],
    ["a greeting that goes on to a question", REAL_CWD, ["hi, can you explain the retry loop in backfill.ts?"], null],
    ["a greeting followed by real work", REAL_CWD, ["hi", "fix typo in README line 3"], null],
    ["a short but real request", REAL_CWD, ["fix typo in README line 3"], null],
    ["a real question in a temp folder with an ordinary name", "/tmp/experiments", ["What does parseConfig return when the file is missing?"], null],
    ["no user message", REAL_CWD, [], "empty"],
    ["unknown page layout and a normal folder", REAL_CWD, null, null],
  ] as const)("%s", (_name, cwd, userTexts, expected) => {
    expect(sessionSkipReason(cwd, userTexts)).toBe(expected);
  });

  test("the work-summary prompts gbrain-dock sends itself are recognized in every language", () => {
    for (const language of Object.keys(HEADINGS) as (keyof typeof HEADINGS)[]) expect(sessionSkipReason(REAL_CWD, [`${worklogPrompt(language)}\n## User\n\nfix the bug`])).toBe("tool-instruction");
  });

  test("the setting is baked into the omp and pi extension", () => {
    expect(renderExtension("omp", withSkip(true))).toContain('"shouldSkipNonConversations": true');
    expect(renderExtension("pi", withSkip(false))).toContain('"shouldSkipNonConversations": false');
  });
});

describe("the page of a session (live capture and import)", () => {
  const toolRun = session("run-1", SCRATCH_CWD, turn("user", FACT_PROMPT), turn("assistant", '{"facts":[]}'));
  const greeting = session("greet-1", REAL_CWD, turn("user", "hi"), turn("assistant", "Hello! How can I help you today?"));
  const shortReal = session("real-1", REAL_CWD, turn("user", "fix typo in README line 3"), turn("assistant", "Fixed."));

  test("case 1 and 2: not saved when the setting is on; case 3: a short real session is", () => {
    const render = sessionCore(withSkip(true)).sessionPage;
    expect(render("claude-code", toolRun)).toBeNull();
    expect(render("claude-code", greeting)).toBeNull();
    expect(render("claude-code", session("empty-1", REAL_CWD, turn("user", "hi")))).toBeNull();
    expect(render("claude-code", shortReal)?.slug).toBe("sessions/claude-code/2026-12-17/real1");
  });

  test("with the setting off everything is saved as before", () => {
    const render = sessionCore(withSkip(false)).sessionPage;
    expect(render("claude-code", toolRun)).not.toBeNull();
    expect(render("claude-code", greeting)).not.toBeNull();
  });

  test.each(["en", "ko"] as const)("the user messages of a stored page are read back (%s)", (language) => {
    const core = sessionCore({ ...withSkip(false), language });
    const page = core.sessionPage("codex", session("two-1", REAL_CWD, turn("user", "first"), turn("assistant", "a"), turn("user", "second"), turn("assistant", "b")))!;
    const body = page.content.slice(page.content.indexOf("\n---", 3) + 4);
    expect(core.storedPageUserTexts(body)).toEqual(["first", "second"]);
    expect(core.storedPageUserTexts("\n# Title\n\n- Tool: codex\n- Working folder: /x\n- Cycles: 0\n")).toEqual([]);
    expect(core.storedPageUserTexts("\n# Something an older version wrote\nfree text\n")).toBeNull();
  });
});

describe("import of session files", () => {
  const dir = mkdtempSync(join(tmpdir(), "dock-skip-"));
  const lines = (...entries: object[]) => entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
  const ref = (tool: "claude-code" | "codex", path: string, sessionId: string): SessionRef => ({ profileId: tool, tool, slugTool: tool, path, size: 1, changeStamp: "1", sessionId, startedAt: at, day: "2026-12-17" });

  function claudeFile(name: string, cwd: string, ...texts: [string, string][]): SessionRef {
    const path = join(dir, `${name}.jsonl`);
    const entries = texts.flatMap(([user, assistant]) => [
      { type: "user", timestamp: at, cwd, message: { role: "user", content: user } },
      ...(assistant ? [{ type: "assistant", timestamp: at, cwd, message: { role: "assistant", content: [{ type: "text", text: assistant }] } }] : []),
    ]);
    writeFileSync(path, lines(...entries.length ? entries : [{ type: "summary", cwd }]));
    return ref("claude-code", path, name);
  }

  function codexFile(name: string, cwd: string, user: string, assistant: string): SessionRef {
    const path = join(dir, `rollout-${name}.jsonl`);
    writeFileSync(path, lines({ timestamp: at, type: "session_meta", payload: { id: name, timestamp: at, cwd } }, { timestamp: at, type: "event_msg", payload: { type: "user_message", message: user } }, { timestamp: at, type: "event_msg", payload: { type: "agent_message", message: assistant } }));
    return ref("codex", path, name);
  }

  test("tool-started runs, greeting-only and empty sessions give no page; a short real session does", async () => {
    const render = sessionCore(withSkip(true)).sessionPage;
    const pageOf = async (source: typeof claudeCodeSource | typeof codexSource, file: SessionRef) => render(file.slugTool, await source.parse(file));
    expect(await pageOf(claudeCodeSource, claudeFile("c1", join(dir, "claude-cwd-48213"), [FACT_PROMPT, '{"facts":[]}']))).toBeNull();
    expect(await pageOf(codexSource, codexFile("c2", join(dir, "codex-cwd-9921"), "Generate a concise title for: regex help", "Regex Help"))).toBeNull();
    expect(await pageOf(claudeCodeSource, claudeFile("c3", REAL_CWD, ["hello", "Hi there!"], ["thanks", "You're welcome!"]))).toBeNull();
    expect(await pageOf(claudeCodeSource, claudeFile("c4", REAL_CWD))).toBeNull();
    expect(await pageOf(claudeCodeSource, claudeFile("c5", REAL_CWD, ["How do I rename a git branch?", "git branch -m old new"]))).not.toBeNull();
    expect(await pageOf(codexSource, codexFile("c6", REAL_CWD, "why does bun test hang?", "A stale lock file."))).not.toBeNull();
  });
});

describe("summaries of pages stored before", () => {
  test("case 1 and 2: the summary pass sends only the real session to the model", async () => {
    const ctx = seedStoredSessions();
    const inputs: string[] = [];
    const result = await runWorklog(ctx, { mcp: fakeMcp(), summarize: async (input) => (inputs.push(input), "## Summary\nx") });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain("fix typo in README line 3");
    expect(result.summarized).toBe(1);
  });

  test("with the setting off every stored session is summarized as before", async () => {
    const ctx = seedStoredSessions();
    ctx.config.capture.shouldSkipNonConversations = false;
    const result = await runWorklog(ctx, { mcp: fakeMcp(), summarize: async () => "## Summary\nx" });
    expect(result.summarized).toBe(3);
  });
});
