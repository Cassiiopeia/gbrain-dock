// Worklog job tests: golden values taken from the Java service (same fixture fed to its compiled classes),
// summarizer providers, the MCP client, retention pruning and the read-only worklog view.

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setLanguage } from "../src/core/i18n.ts";

// The golden page is the Korean one; the language is global, so set it per test and restore the default after.
beforeEach(() => setLanguage("ko"));
afterAll(() => setLanguage("en"));
import { mkdirSync, readFileSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../src/core/context.ts";
import { DockError } from "../src/core/contract.ts";
import { makeMcpClient, type McpClient } from "../src/maintenance/mcp-client.ts";
import { claudeArgs, claudeEnv, makeSummarizer, worklogPrompt, type SummarizerSpawn } from "../src/maintenance/summarizer.ts";
import {
  contentRoot,
  jacksonQuote,
  listWorklogsIn,
  listWorklogs,
  readWorklog,
  readWorklogIn,
  runWorklog,
  truncateTranscript,
  worklogStatePath,
} from "../src/maintenance/worklog.ts";
import { fakeFetch, tempCtx } from "./engine-helpers.ts";

const BRAIN = "fc5cc320-7e0c-4830-b32c-37172e31c43b";
const SESSION_ID = "01a20ac5-d646-75b3-8295-29d9a054ec8a";
const SLUG1 = "sessions/omp/2026-11-20/01a20ac5d646-0900";
const SLUG2 = "sessions/omp/2026-11-22/01a20ac5d646-1000";
const FILE1 =
  "---\ntype: conversation\ntitle: '[omp] 🛑 DEV: \"따옴표\" \\ 테스트'\nsession_id: 01a20ac5-d646-75b3-8295-29d9a054ec8a\ncwd: D:\\work\\sample-repo\\\ndate: 2026-11-20T01:03:02.301Z\ntags:\n  - omp\n---\n\n# 첫 답변\n\n탭\t제어\u0001문자\n";
const FILE2 =
  "---\r\ntype: conversation\r\ntitle: '[omp] 다른 제목'\r\nsession_id: 01a20ac5-d646-75b3-8295-29d9a054ec8a\r\n---\r\n\r\n# 두번째\r\n내용 끝\r\n";

/** Values produced by the Java GbrainWorklogService (via reflection on its compiled classes) for FILE1 + FILE2. */
const GOLDEN_TRANSCRIPT = "\n# 첫 답변\n\n탭\t제어\u0001문자\n\n\n\r\n# 두번째\r\n내용 끝\r\n\n\n";
const GOLDEN_HASH = "e88780a4e6bd2dabbeac262327ada50fdc7d283f63da2737b81140315f847135:f2";
const GOLDEN_SLUG = "worklog/2026-11-20/01a20ac5d646";
const GOLDEN_PAGE =
  "---\ntitle: \"[업무] 🛑 DEV: \\\"따옴표\\\" \\\\ 테스트\"\ntype: note\ntags: [\"worklog\", \"repo:sample-repo\"]\nsession_id: \"01a20ac5-d646-75b3-8295-29d9a054ec8a\"\ncwd: \"D:\\\\work\\\\sample-repo\\\\\"\ndate: 2026-11-20\nsummarized_by: claude-cli:claude-haiku-5-5\n---\n\n# [업무] 🛑 DEV: \"따옴표\" \\ 테스트\n\n- 작업 폴더: D:\\work\\sample-repo\\\n- 원문: sessions/omp/2026-11-20/01a20ac5d646-0900, sessions/omp/2026-11-22/01a20ac5d646-1000\n\n## 일감\n없음\n";
const EOL = process.platform === "win32" ? "\r\n" : "\n";

/** provider, model and claudeBin go to config.ai (the LLM choice); everything else to config.summarize. */
function makeCtx(config: Record<string, unknown> = {}, today = new Date(2026, 10, 25, 9, 0, 0)): Ctx {
  const { provider = "claude-cli", model = "claude-haiku-5-5", claudeBin = null, ...summarize } = config as Record<string, unknown>;
  const ai = { provider, model: String(model).replace(/^openai:/, ""), claudeBin, baseUrl: provider === "openai-compatible" ? "http://ai.test/v1" : "" };
  const ctx = tempCtx({ config: { ai, summarize, language: "ko" } });
  ctx.now = () => today;
  return ctx;
}

function root(ctx: Ctx): string {
  return join(ctx.gbrainHome, ".gbrain", "content", BRAIN, "default");
}

function writePage(ctx: Ctx, slug: string, text: string): void {
  const file = join(root(ctx), `${slug}.md`);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text, "utf8");
}

function seed(ctx: Ctx): void {
  writePage(ctx, SLUG1, FILE1);
  writePage(ctx, SLUG2, FILE2);
}

interface FakeMcp extends McpClient {
  puts: { slug: string; content: string }[];
  deletes: string[];
  gets: string[];
}

function fakeMcp(missing: string[] = [], failDelete = false): FakeMcp {
  const mcp: FakeMcp = {
    puts: [],
    deletes: [],
    gets: [],
    async callTool() {
      return {};
    },
    async getPage(slug) {
      mcp.gets.push(slug);
      return missing.includes(slug) ? null : { revision: "rev-1" };
    },
    async putPage(slug, content) {
      mcp.puts.push({ slug, content });
    },
    async deletePage(slug) {
      if (failDelete) throw new Error("gbrain delete_page HTTP 500: boom");
      mcp.deletes.push(slug);
    },
  };
  return mcp;
}

describe("runWorklog", () => {
  test("golden: page text, slug, state hash and state file match the Java service", async () => {
    const ctx = makeCtx();
    seed(ctx);
    const mcp = fakeMcp();
    const inputs: string[] = [];
    const progress: string[] = [];
    const result = await runWorklog(ctx, {
      mcp,
      summarize: async (input) => {
        inputs.push(input);
        return "## 일감\n없음";
      },
      progress: (text) => progress.push(text),
    });
    expect(inputs).toEqual([GOLDEN_TRANSCRIPT]);
    expect(mcp.gets).toEqual([SLUG2]);
    expect(mcp.puts).toEqual([{ slug: GOLDEN_SLUG, content: GOLDEN_PAGE }]);
    expect(readFileSync(worklogStatePath(ctx), "utf8")).toBe(`{${EOL}  "${SESSION_ID}" : "${GOLDEN_HASH}"${EOL}}`);
    expect(progress).toEqual(["요약 1/1", "오래된 원문 정리"]);
    expect(result).toEqual({ summarized: 1, unchanged: 0, pruned: 0, failures: [], text: "요약 1건, 변화 없음 0건, 원문 정리 0건" });
  });

  test("a state file copied from the Java service skips the unchanged session", async () => {
    const ctx = makeCtx();
    seed(ctx);
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(worklogStatePath(ctx), `{\r\n  "${SESSION_ID}" : "${GOLDEN_HASH}"\r\n}`);
    const mcp = fakeMcp();
    let calls = 0;
    const result = await runWorklog(ctx, { mcp, summarize: async () => (calls++, "x") });
    expect(calls).toBe(0);
    expect(mcp.gets).toEqual([]);
    expect(result.text).toBe("요약 0건, 변화 없음 1건, 원문 정리 0건");
  });

  test("a session whose last page is gone from gbrain is skipped and not recorded", async () => {
    const ctx = makeCtx();
    seed(ctx);
    const result = await runWorklog(ctx, { mcp: fakeMcp([SLUG2]), summarize: async () => "x" });
    expect(result.unchanged).toBe(1);
    expect(result.summarized).toBe(0);
    expect(existsSync(worklogStatePath(ctx))).toBe(false);
  });

  test("a failing summary is reported with the session title and retried next time", async () => {
    const ctx = makeCtx();
    seed(ctx);
    const logs: string[] = [];
    const result = await runWorklog(ctx, {
      mcp: fakeMcp(),
      summarize: async () => {
        throw new Error("claude 응답 시간 초과(180초)");
      },
      log: (line) => logs.push(line),
    });
    expect(result.failures).toEqual(['🛑 DEV: "따옴표" \\ 테스트: claude 응답 시간 초과(180초)']);
    expect(logs).toEqual([`[Worklog] session ${SESSION_ID} summary failed (other): claude 응답 시간 초과(180초)`]);
    expect(existsSync(worklogStatePath(ctx))).toBe(false);
  });

  test("long transcripts keep only the tail", async () => {
    expect(truncateTranscript("abcdef", 6)).toBe("abcdef");
    expect(truncateTranscript("abcdef", 4)).toBe("(앞부분 생략)\ncdef");
    const ctx = makeCtx({ maxTranscriptChars: 10 });
    seed(ctx);
    const inputs: string[] = [];
    await runWorklog(ctx, { mcp: fakeMcp(), summarize: async (input) => (inputs.push(input), "s") });
    expect(inputs).toEqual(["(앞부분 생략)\n" + GOLDEN_TRANSCRIPT.slice(-10)]);
  });

  test("raw pages of summarized sessions older than the retention period are deleted", async () => {
    const ctx = makeCtx({ retentionDays: 14 }, new Date(2026, 11, 7, 9, 0, 0));
    seed(ctx);
    const mcp = fakeMcp();
    const result = await runWorklog(ctx, { mcp, summarize: async () => "s" });
    expect(mcp.deletes).toEqual([SLUG1, SLUG2]);
    expect(result.text).toBe("요약 1건, 변화 없음 0건, 원문 정리 1건");
  });

  test("the cutoff is exclusive: lastDate equal to today - retentionDays is kept", async () => {
    const ctx = makeCtx({ retentionDays: 14 }, new Date(2026, 11, 6, 9, 0, 0));
    seed(ctx);
    const mcp = fakeMcp();
    await runWorklog(ctx, { mcp, summarize: async () => "s" });
    expect(mcp.deletes).toEqual([]);
  });

  test("retentionDays 0 keeps raw pages; delete failures are reported", async () => {
    const keep = makeCtx({ retentionDays: 0 }, new Date(2027, 0, 30));
    seed(keep);
    const keptMcp = fakeMcp();
    await runWorklog(keep, { mcp: keptMcp, summarize: async () => "s" });
    expect(keptMcp.deletes).toEqual([]);

    const fail = makeCtx({ retentionDays: 1 }, new Date(2027, 0, 30));
    seed(fail);
    const result = await runWorklog(fail, { mcp: fakeMcp([], true), summarize: async () => "s" });
    expect(result.pruned).toBe(0);
    expect(result.failures).toEqual(['🛑 DEV: "따옴표" \\ 테스트 원문 정리: gbrain delete_page HTTP 500: boom']);
  });

  test("files without a session_id fall back to the slug; sessions run in id order", async () => {
    const ctx = makeCtx();
    writePage(ctx, "sessions/omp/2026-11-21/ZA", "---\ntitle: plain\nsession_id: 'S-2_X'\n---");
    writePage(ctx, "sessions/omp/2026-11-21/zz", "---\ntitle:   \"[ompb]Second\"  \r\nsession_id: 'S-2_X'\ncwd: /home/u/repo//\n---\nbody2");
    writePage(ctx, "sessions/omp/2026-11-21/a_b", "\uFEFF---\ntitle: bom\n---\nbom body");
    const mcp = fakeMcp();
    const inputs: string[] = [];
    await runWorklog(ctx, { mcp, summarize: async (input) => (inputs.push(input), "s") });
    expect(mcp.puts.map((p) => p.slug)).toEqual(["worklog/2026-11-21/s2x", "worklog/2026-11-21/sessionsomp2"]);
    expect(inputs[0]).toBe("---\ntitle: plain\nsession_id: 'S-2_X'\n---\n\nbody2\n\n");
    expect(inputs[1]).toBe("\uFEFF---\ntitle: bom\n---\nbom body\n\n");
    expect(mcp.puts[0].content).toContain('tags: ["worklog", "repo:unknown"]');
  });

  test("the default folder must be exactly one", () => {
    const ctx = makeCtx();
    expect(() => contentRoot(ctx)).toThrow(DockError);
    mkdirSync(join(ctx.gbrainHome, ".gbrain", "content", "a", "default"), { recursive: true });
    expect(contentRoot(ctx)).toBe(join(ctx.gbrainHome, ".gbrain", "content", "a", "default"));
    mkdirSync(join(ctx.gbrainHome, ".gbrain", "content", "b", "default"), { recursive: true });
    expect(() => contentRoot(ctx)).toThrow("gbrain default 폴더를 하나로 정할 수 없음(2개)");
  });

  test("front matter strings are quoted like Jackson", () => {
    expect(jacksonQuote('q"b\\s\u0001\u001f\t\n\r\b\f\u007f/한\u2028')).toBe('"q\\"b\\\\s\\u0001\\u001F\\t\\n\\r\\b\\f\u007f/한\u2028"');
  });
});

describe("summarizer", () => {
  test("claude-cli: Java command line, scrubbed env, prompt + input on stdin", async () => {
    const ctx = makeCtx({ provider: "claude-cli", claudeBin: "C:/bin/claude.exe", timeoutSeconds: 7 });
    ctx.env = { PATH: "x", ANTHROPIC_API_KEY: "k", anthropic_auth_token: "t", ANTHROPIC_BASE_URL: "u", CLAUDE_CODE_USE_BEDROCK: "1", KEEP: "y" };
    const calls: { cmd: string[]; env: Record<string, string>; stdin: string; timeoutMs: number }[] = [];
    const spawn: SummarizerSpawn = async (cmd, opts) => {
      calls.push({ cmd, env: opts.env, stdin: new TextDecoder().decode(opts.stdin), timeoutMs: opts.timeoutMs });
      return { exitCode: 0, stdout: JSON.stringify([{ type: "system" }, { type: "result", result: "  요약 본문\n", is_error: false }]), timedOut: false };
    };
    const summary = await makeSummarizer(ctx, { spawn })("대화");
    expect(summary).toBe("요약 본문");
    expect(calls[0].cmd).toEqual(["C:/bin/claude.exe", "--print", "--no-session-persistence", "--output-format", "json", "--model", "claude-haiku-5-5", "--tools", "", "--strict-mcp-config", "--setting-sources", ""]);
    expect(calls[0].cmd).toEqual(claudeArgs("C:/bin/claude.exe", "claude-haiku-5-5"));
    const expectedEnv: Record<string, string> = { PATH: "x", KEEP: "y" };
    if (process.platform !== "win32") expectedEnv.anthropic_auth_token = "t";
    expect(calls[0].env).toEqual(expectedEnv);
    expect(claudeEnv({ CLAUDE_CODE_USE_VERTEX: "1", A: undefined, B: "b" })).toEqual({ B: "b" });
    expect(calls[0].stdin).toBe(worklogPrompt("ko") + "대화");
    expect(calls[0].timeoutMs).toBe(7000);
  });

  test("claude-cli: errors, empty answers and timeouts", async () => {
    const ctx = makeCtx({ provider: "claude-cli", claudeBin: "claude", timeoutSeconds: 3 });
    const run = (r: { exitCode: number | null; stdout: string; timedOut: boolean }) => makeSummarizer(ctx, { spawn: async () => r })("x");
    await expect(run({ exitCode: 1, stdout: '{"is_error":true,"api_error_status":429,"result":"rate"}', timedOut: false })).rejects.toThrow("claude error 429: rate");
    await expect(run({ exitCode: 1, stdout: "", timedOut: false })).rejects.toThrow("claude returned an empty answer (exit 1)");
    await expect(run({ exitCode: null, stdout: "", timedOut: true })).rejects.toThrow("claude did not answer within 3 s");
  });

  test("openai-compatible: chat completions with the API key and the bare model name", async () => {
    const ctx = makeCtx({ provider: "openai-compatible", model: "openai:company/model-a" });
    ctx.config.ai.baseUrl = "http://ai.test/v1/";
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetch = fakeFetch({
      "http://ai.test/v1/chat/completions": (url, init) => {
        seen.push({ url, init });
        return new Response(JSON.stringify({ choices: [{ message: { content: "\n 요약 \n" } }] }));
      },
    });
    const summary = await makeSummarizer(ctx, { fetch: fetch as never, apiKey: async () => "sk-1" })("대화");
    expect(summary).toBe("요약");
    const headers = seen[0].init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-1");
    expect(JSON.parse(String(seen[0].init!.body))).toEqual({ model: "company/model-a", max_tokens: 2048, messages: [{ role: "user", content: worklogPrompt("ko") + "대화" }] });
    await expect(makeSummarizer(ctx, { fetch: fetch as never, apiKey: async () => null })("x")).rejects.toThrow("no API key is stored");
  });

  test("the worklog page records the provider and model as summarized_by", async () => {
    const ctx = makeCtx({ provider: "openai-compatible", model: "company/model-a" });
    seed(ctx);
    const mcp = fakeMcp();
    await runWorklog(ctx, { mcp, summarize: async () => "s" });
    expect(mcp.puts[0].content).toContain("\nsummarized_by: openai:company/model-a\n");
  });
});

describe("mcp client", () => {
  const URL = "http://127.0.0.1:3131/mcp";

  function server(answer: (tool: string, args: Record<string, unknown>) => { status?: number; body: string }) {
    const requests: { headers: Record<string, string>; body: any }[] = [];
    const fetch = fakeFetch({
      [URL]: (_url, init) => {
        const body = JSON.parse(String(init!.body));
        requests.push({ headers: init!.headers as Record<string, string>, body });
        const r = answer(body.params.name, body.params.arguments);
        return new Response(r.body, { status: r.status ?? 200 });
      },
    });
    return { requests, client: makeMcpClient({ url: URL, token: "tok", fetch }) };
  }
  const sse = (text: string, isError = false) =>
    `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }], isError } })}\n\n`;

  test("get_page: SSE answer, page_not_found is null", async () => {
    const { client, requests } = server((_tool, args) =>
      args.slug === "gone" ? { body: sse(JSON.stringify({ error: "page_not_found", code: "page_not_found" }), true) } : { body: sse(JSON.stringify({ slug: args.slug, revision: 7 })) },
    );
    expect(await client.getPage("a")).toEqual({ revision: "7" });
    expect(await client.getPage("gone")).toBeNull();
    expect(requests[0].headers).toEqual({ Authorization: "Bearer tok", "Content-Type": "application/json", Accept: "application/json, text/event-stream" });
    expect(requests[0].body).toEqual({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_page", arguments: { slug: "a" } } });
  });

  test("put_page reads the revision first; delete_page passes it; missing pages are not deleted", async () => {
    const { client, requests } = server((tool, args) => {
      if (tool === "get_page") return { body: args.slug === "new" ? sse(JSON.stringify({ code: "page_not_found", error: "x" })) : sse(JSON.stringify({ revision: "r9" })) };
      return { body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{\"ok\":true}" }] } }) };
    });
    await client.putPage("old", "body");
    await client.putPage("new", "body");
    await client.deletePage("old");
    await client.deletePage("new");
    const calls = requests.map((r) => [r.body.params.name, r.body.params.arguments]);
    const put1 = calls[1][1] as Record<string, unknown>;
    expect(calls[1][0]).toBe("put_page");
    expect(Object.keys(put1)).toEqual(["slug", "content", "ingested_via", "expected_revision", "request_id"]);
    expect(put1).toMatchObject({ slug: "old", content: "body", ingested_via: "gbrain-dock", expected_revision: "r9" });
    expect(calls[3]).toEqual(["put_page", expect.not.objectContaining({ expected_revision: expect.anything() })]);
    expect(calls.slice(4)).toEqual([["get_page", { slug: "old" }], ["delete_page", { slug: "old", expected_revision: "r9" }], ["get_page", { slug: "new" }]]);
  });

  test("HTTP, JSON-RPC and tool errors throw", async () => {
    const http = server(() => ({ status: 401, body: "unauthorized" })).client;
    await expect(http.callTool("get_page", { slug: "a" })).rejects.toThrow("gbrain get_page HTTP 401: unauthorized");
    const rpc = server(() => ({ body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "no tool" } }) })).client;
    await expect(rpc.callTool("x", {})).rejects.toThrow("gbrain x: no tool");
    const tool = server(() => ({ body: sse(JSON.stringify({ error: "conflict", code: "revision_conflict" })) })).client;
    await expect(tool.putPage("a", "b")).rejects.toThrow('gbrain get_page: {"error":"conflict","code":"revision_conflict"}');
  });
});

describe("worklog view", () => {
  function write(dir: string, rel: string, text: string, mtimeSeconds: number): void {
    const file = join(dir, rel);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text, "utf8");
    utimesSync(file, mtimeSeconds, mtimeSeconds);
  }
  const page = (title: string) => `---\ntype: note\ntitle: ${title}\ncwd: D:\\repo\\cm\nsummarized_by: claude-haiku-5-5\ntags:\n  - worklog\n---\n\n# 본문\n- 한 일\n`;

  test("newest date first, then most recently modified; titles unquoted", () => {
    const ctx = makeCtx();
    const dir = join(root(ctx), "worklog");
    write(dir, "2026-11-20/aaa111.md", page("'[업무] 옛날 작업'"), 1000);
    write(dir, "2026-11-23/bbb222.md", page("'[업무] today''s 작업'"), 1000);
    write(dir, "2026-11-23/ccc333.md", page("'[업무] 나중 작업'"), 2000);
    write(dir, "2026-11-23/notes.txt", "x", 1000);
    write(dir, "misc/ddd444.md", page("'[업무] 날짜 폴더 아님'"), 1000);
    write(dir, "2026-11-23/UPPER1.md", page("x"), 1000);
    const items = listWorklogs(ctx);
    expect(items.map((i) => i.id)).toEqual(["ccc333", "bbb222", "aaa111"]);
    expect(items[1].title).toBe("today's 작업");
    expect(items[2]).toEqual({ date: "2026-11-20", id: "aaa111", title: "옛날 작업", cwd: "D:\\repo\\cm", model: "claude-haiku-5-5" });
    expect(listWorklogsIn(join(dir, "nothere"))).toEqual([]);
  });

  test("read returns the body without front matter and rejects other paths", () => {
    const ctx = makeCtx();
    const dir = join(root(ctx), "worklog");
    write(dir, "2026-11-23/bbb222.md", page("'[업무] 작업'"), 1000);
    write(dir, "secret.md", "secret", 1000);
    expect(readWorklog(ctx, "2026-11-23", "bbb222")).toBe("# 본문\n- 한 일\n");
    expect(readWorklogIn(dir, "..", "secret")).toBeNull();
    expect(readWorklogIn(dir, "2026-11-23", "..\\..\\secret")).toBeNull();
    expect(readWorklogIn(dir, "2026-11-23", "BBB222")).toBeNull();
    expect(readWorklogIn(dir, "2026-11-23", "nothere")).toBeNull();
  });
});
