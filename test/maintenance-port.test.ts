import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyFailure } from "../src/core/failure-reason.ts";
import { callWrite } from "../src/maintenance/mcp-client.ts";
import { globOfPaths, globsOverlap } from "../src/maintenance/doc-discover-glob.ts";
import { FailureBreaker, isGivenUp, recordSessionFailure, MAX_SESSION_ATTEMPTS, type FailureLedger } from "../src/maintenance/summary-failure.ts";
import { backfillSource } from "../src/maintenance/backfill-sources/index.ts";
import { foreignScriptRatio, HEADINGS, summaryStamp, withFormatCheck } from "../src/maintenance/summarizer.ts";
import { CATCH_UP_MS, MaintenanceScheduler } from "../src/maintenance/schedule.ts";
import { parseLeveled, parseMaintenanceHeader, inferLevel } from "../src/logs/parse.ts";

describe("failure classes and the breaker", () => {
  test("model-side failures stop a run, text-side ones never do", () => {
    const breaker = new FailureBreaker();
    expect(breaker.failure(classifyFailure("HTTP 401 from https://x.example: nope"))).toBe(true);
    breaker.success();
    const kinds = ["timed out: no answer within 60 s", "timed out: no answer within 60 s"].map(classifyFailure);
    expect(kinds).toEqual(["timeout", "timeout"]);
    expect(breaker.failure("timeout")).toBe(false);
    expect(breaker.failure("timeout")).toBe(false);
    expect(breaker.failure("timeout")).toBe(true);
    breaker.success();
    for (let i = 0; i < 5; i++) expect(breaker.failure("other")).toBe(false);
  });

  test("a session that failed on its own text is given up after the attempt limit, until its text changes", () => {
    const ledger: FailureLedger = {};
    for (let i = 0; i < MAX_SESSION_ATTEMPTS; i++) recordSessionFailure(ledger, "s1", "h1", "empty", new Date());
    expect(isGivenUp(ledger, "s1", "h1")).toBe(true);
    expect(isGivenUp(ledger, "s1", "h2")).toBe(false);
  });
});

describe("summary format", () => {
  test("the stamp carries the layout version", () => {
    expect(summaryStamp("x")).toMatch(/^[0-9a-f]{64}:f2$/);
  });

  test("foreign script is measured against the language's own script", () => {
    expect(foreignScriptRatio("회의 내용을 정리했다", "ko")).toBe(0);
    expect(foreignScriptRatio("会议内容 정리", "ko")).toBeGreaterThan(0.5);
    expect(foreignScriptRatio("这是摘要", "zh-CN")).toBe(0);
    expect(foreignScriptRatio("요약 요약 摘要", "zh-CN")).toBeGreaterThan(0.5);
  });

  test("a wrong answer is rewritten once and the better one kept; the model that wrote it is reported", async () => {
    const good = HEADINGS.en.join("\nx\n");
    const inputs: string[] = [];
    const summarize = withFormatCheck(async (input, onModel) => {
      inputs.push(input);
      onModel?.(inputs.length === 1 ? "main" : "fallback");
      return inputs.length === 1 ? "no headings" : good;
    }, "en");
    let model = "";
    expect(await summarize("t", (name) => (model = name))).toBe(good);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).toContain("## Summary");
    expect(model).toBe("fallback");
    inputs.length = 0;
    const ok = withFormatCheck(async (input) => (inputs.push(input), good), "en");
    await ok("t");
    expect(inputs).toHaveLength(1);
  });
});

describe("write_pending", () => {
  test("repeats the same request id until the write settles", async () => {
    const ids: unknown[] = [];
    let calls = 0;
    const mcp = {
      callTool: async (_name: string, args: Record<string, unknown>) => {
        ids.push(args.request_id);
        if (++calls < 3) throw new Error("write_pending: accepted");
        return { ok: true };
      },
    };
    expect(await callWrite(mcp, "put_page", { slug: "a" }, 5000, 1)).toEqual({ ok: true });
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
  });

  test("another error is thrown at once", async () => {
    const mcp = { callTool: async () => Promise.reject(new Error("HTTP 500")) };
    await expect(callWrite(mcp, "put_page", {}, 5000, 1)).rejects.toThrow("HTTP 500");
  });
});

describe("document folder patterns", () => {
  test("sibling worktrees merge into one pattern and overlap their own members", () => {
    const glob = globOfPaths(["/w/a/docs/x", "/w/b/docs/x", "/w/c/docs/x"]);
    expect(glob).toBe("/w/*/docs/x");
    expect(globsOverlap(glob!, "/w/a/docs/x")).toBe(true);
    expect(globsOverlap(glob!, "/other/docs/x")).toBe(false);
  });
});

describe("past conversation adapters", () => {
  function sessionRef(tool: "omp" | "claude-code" | "codex", path: string, id: string) {
    return { profileId: "p", tool, slugTool: tool, path, size: 1, changeStamp: "1", sessionId: id, startedAt: "2026-01-02T03:04:05.000Z", day: "2026-01-02" };
  }
  const dir = mkdtempSync(join(tmpdir(), "backfill-"));

  test("omp keeps the branch the session ended on", async () => {
    const file = join(dir, "omp.jsonl");
    const lines = [
      { type: "session", id: "s1", timestamp: "2026-01-02T03:04:05.000Z", cwd: "/p" },
      { type: "message", id: "a", parentId: null, timestamp: "t1", message: { role: "user", content: [{ type: "text", text: "first" }] } },
      { type: "message", id: "b", parentId: "a", timestamp: "t2", message: { role: "assistant", content: [{ type: "text", text: "abandoned" }] } },
      { type: "message", id: "c", parentId: "a", timestamp: "t3", message: { role: "assistant", content: [{ type: "text", text: "kept" }] } },
    ];
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
    const info = await backfillSource("omp").parse(sessionRef("omp", file, "s1"));
    const texts = info.entries.map((e) => (e as { message: { content: { text: string }[] } }).message.content[0]!.text);
    expect(texts).toEqual(["first", "kept"]);
    expect(info.cwd).toBe("/p");
  });

  test("Claude Code skips slash-command echoes and sidechains", async () => {
    const file = join(dir, "claude.jsonl");
    const lines = [
      { type: "user", timestamp: "t1", cwd: "/p", message: { role: "user", content: "<command-name>/clear</command-name>" } },
      { type: "user", timestamp: "t2", message: { role: "user", content: "real question" } },
      { type: "assistant", timestamp: "t3", isSidechain: true, message: { role: "assistant", content: [{ type: "text", text: "side" }] } },
      { type: "assistant", timestamp: "t4", message: { role: "assistant", content: [{ type: "text", text: "answer" }] } },
    ];
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
    const info = await backfillSource("claude-code").parse(sessionRef("claude-code", file, "c1"));
    expect(info.entries).toHaveLength(2);
    expect(info.cwd).toBe("/p");
  });

  test("Codex prefers the event stream and drops injected context", async () => {
    const file = join(dir, "rollout-2026-01-02T03-04-05-abc.jsonl");
    const lines = [
      { type: "session_meta", timestamp: "t0", payload: { id: "abc", cwd: "/p", timestamp: "2026-01-02T03:04:05.000Z" } },
      { type: "response_item", timestamp: "t1", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>x</environment_context>" }] } },
      { type: "event_msg", timestamp: "t2", payload: { type: "user_message", message: "typed" } },
      { type: "event_msg", timestamp: "t3", payload: { type: "agent_message", message: "said" } },
    ];
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
    const source = backfillSource("codex");
    expect(source.sessionId("", "rollout-2026-01-02T03-04-05-abc")).toBe("abc");
    const info = await source.parse(sessionRef("codex", file, "abc"));
    expect(info.entries).toHaveLength(2);
    mkdirSync(join(dir, "x"), { recursive: true });
  });
});

describe("scheduler catch-up", () => {
  const schedule = { enabled: true, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], times: ["12:00"] };

  test("a slot missed while the PC was off runs once when it is up again, only when an earlier run is on record", () => {
    const slot = new Date(2026, 0, 5, 12, 0, 0);
    const at = (minutes: number) => new Date(slot.getTime() + minutes * 60_000);
    let fired = 0;
    const lateAt = at(180);
    const withRecord = new MaintenanceScheduler(() => schedule, () => fired++, { now: () => lateAt, lastRunAt: () => new Date(slot.getTime() - 86_400_000) });
    withRecord.tick();
    const withoutRecord = new MaintenanceScheduler(() => schedule, () => fired++, { now: () => lateAt, lastRunAt: () => null });
    withoutRecord.tick();
    const tooLate = new MaintenanceScheduler(() => schedule, () => fired++, { now: () => new Date(slot.getTime() + CATCH_UP_MS + 60_000), lastRunAt: () => new Date(slot.getTime() - 86_400_000) });
    tooLate.tick();
    expect(fired).toBe(1);
  });
});

describe("log parsing", () => {
  test("levels come from the line, the text or the local header", () => {
    expect(parseLeveled("2026-01-02T03:04:05.000Z WARN [app] slow")).toMatchObject({ level: "WARN", tag: "app", message: "slow" });
    expect(parseMaintenanceHeader("=== 2026-01-02 03:04:05 gbrain embed --stale")).toMatchObject({ tag: "gbrain", message: "gbrain embed --stale" });
    expect(inferLevel("0 errors")).toBe("INFO");
    expect(inferLevel("request failed: ECONNREFUSED")).toBe("ERROR");
    expect(inferLevel("level=WARN msg=x")).toBe("WARN");
  });
});
