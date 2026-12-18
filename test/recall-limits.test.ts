// Automatic search and saving of the AI tool extension on a slow or busy brain: one time limit, a rest after a slow or
// timed-out search, "search only when needed", and a save that is sent again with the same request_id. The extension core
// runs here against a fake gbrain MCP endpoint and a fake clock.

import { describe, expect, test } from "bun:test";
import { basename } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { DEFAULT_CONFIG } from "../src/core/config.ts";
import { renderExtension } from "../src/harness/omp-render.ts";
import { validateConfigValue } from "../src/commands/config.ts";
import coreTemplate from "../templates/omp/gbrain-memory.core.ts.tmpl" with { type: "text" };

interface Call {
  name: string;
  args: Record<string, unknown>;
}

/** What the fake endpoint answers: ok (a JSON result), a quick error text, or a time-out (the clock moves by the limit and the call throws TimeoutError). */
type Answer = { latencyMs?: number; result?: unknown; errorText?: string; status?: number; isTimeout?: boolean };

const CONN = { url: "http://127.0.0.1:1/mcp", auth: "Bearer test", tool: "omp" };
const HITS = { results: [{ title: "Retry policy", snippet: "retry with backoff", source_id: "common" }] };
const FACTS = { facts: [{ fact: "retries are capped at three" }] };

function loadCore(recall: Partial<typeof DEFAULT_CONFIG.recall>, answer: (call: Call) => Answer) {
  const settings = {
    language: "en",
    recall: { ...DEFAULT_CONFIG.recall, ...recall },
    capture: { sessions: true, maskSecrets: false, shouldSkipNonConversations: true },
  };
  let nowMs = 1_000_000;
  const calls: Call[] = [];
  const FakeDate = class extends Date {
    static override now() {
      return nowMs;
    }
  };
  const fakeFetch = async (_url: string, init: { body: string }) => {
    const { params } = JSON.parse(init.body) as { params: { name: string; arguments: Record<string, unknown> } };
    const call: Call = { name: params.name, args: params.arguments };
    calls.push(call);
    const reply = answer(call);
    nowMs += reply.latencyMs ?? 0;
    if (reply.isTimeout) throw Object.assign(new Error("The operation timed out."), { name: "TimeoutError" });
    if (reply.status) return { ok: false, status: reply.status, text: async () => "" };
    const text = reply.errorText ?? JSON.stringify(reply.result ?? {});
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { isError: reply.errorText !== undefined, content: [{ type: "text", text }] } });
    return { ok: true, status: 200, text: async () => `data: ${body}\n` };
  };
  const transpiled = new Bun.Transpiler({ loader: "ts" }).transformSync(coreTemplate);
  const build = new Function(
    "SETTINGS", "existsSync", "readFileSync", "basename", "fetch", "setTimeout", "Date",
    `${transpiled}\nreturn { recallFor, makePageWriter };`,
  );
  const core = build(settings, existsSync, readFileSync, basename, fakeFetch, (fn: () => void) => fn(), FakeDate) as {
    recallFor(conn: typeof CONN, prompt: string): Promise<{ text: string } | { warn: string } | null>;
    makePageWriter(): (conn: typeof CONN, slug: string, content: string, onError: (msg: string) => void) => void;
  };
  return { ...core, calls, advanceSeconds: (seconds: number) => void (nowMs += seconds * 1000) };
}

const PROMPT = "How should the retry loop in backfill.ts behave?";
const healthy = (call: Call): Answer => ({ latencyMs: 300, result: call.name === "query" ? HITS : FACTS });

describe("settings", () => {
  test("defaults: search for every prompt, 8 s for the whole search, a 60 s rest", () => {
    expect(DEFAULT_CONFIG.recall).toMatchObject({ mode: "always", timeoutMs: 8000, pauseSeconds: 60 });
  });

  test("mode and rest are baked into the omp and pi extension", () => {
    const config = { ...DEFAULT_CONFIG, recall: { ...DEFAULT_CONFIG.recall, mode: "when_needed" as const, pauseSeconds: 5 } };
    for (const kind of ["omp", "pi"] as const) {
      const text = renderExtension(kind, config);
      expect(text).toContain('"mode": "when_needed"');
      expect(text).toContain('"pauseSeconds": 5');
    }
  });

  test("recall.mode takes always or when_needed; recall.pauseSeconds takes 0 or more", () => {
    expect(validateConfigValue(["recall", "mode"], "when_needed")).toBe("when_needed");
    expect(() => validateConfigValue(["recall", "mode"], "sometimes")).toThrow("always, when_needed");
    expect(validateConfigValue(["recall", "pauseSeconds"], 0)).toBe(0);
    expect(() => validateConfigValue(["recall", "pauseSeconds"], -1)).toThrow("at least 0");
  });
});

describe("automatic search", () => {
  test("a healthy brain is searched for every prompt (documents and memories together)", async () => {
    const core = loadCore({}, healthy);
    for (let prompt = 0; prompt < 3; prompt++) {
      const found = await core.recallFor(CONN, PROMPT);
      expect(found).toMatchObject({ text: expect.stringContaining("Retry policy") });
    }
    expect(core.calls.map((call) => call.name)).toEqual(["query", "recall", "query", "recall", "query", "recall"]);
  });

  test("a slow answer is still used, then the search rests; it starts again after the rest", async () => {
    // The embedding provider of the brain is down: both searches answer after about 6 s, inside the 8 s limit
    const core = loadCore({}, (call) => ({ latencyMs: 6000, result: call.name === "query" ? HITS : FACTS }));
    expect(await core.recallFor(CONN, PROMPT)).toMatchObject({ text: expect.stringContaining("Retry policy") });
    expect(core.calls).toHaveLength(2);

    expect(await core.recallFor(CONN, PROMPT)).toBeNull();
    expect(await core.recallFor(CONN, PROMPT)).toBeNull();
    expect(core.calls).toHaveLength(2);

    core.advanceSeconds(61);
    expect(await core.recallFor(CONN, PROMPT)).not.toBeNull();
    expect(core.calls).toHaveLength(4);
  });

  test("a time-out says so once, then the search rests without another warning", async () => {
    const core = loadCore({}, () => ({ latencyMs: 8000, isTimeout: true }));
    const first = await core.recallFor(CONN, PROMPT);
    expect(first).toEqual({ warn: expect.stringContaining("timed out (8s)") });
    expect(first).toEqual({ warn: expect.stringContaining("rests for 60s") });
    expect(await core.recallFor(CONN, PROMPT)).toBeNull();
    expect(core.calls).toHaveLength(2);
  });

  test("with a rest of 0 seconds every prompt is searched again", async () => {
    const core = loadCore({ pauseSeconds: 0 }, () => ({ latencyMs: 8000, isTimeout: true }));
    await core.recallFor(CONN, PROMPT);
    await core.recallFor(CONN, PROMPT);
    expect(core.calls).toHaveLength(4);
  });

  test("one quick error of the two searches does not stop the other from being used", async () => {
    const core = loadCore({}, (call) => (call.name === "recall" ? { latencyMs: 20, errorText: "unavailable" } : healthy(call)));
    expect(await core.recallFor(CONN, PROMPT)).toMatchObject({ text: expect.stringContaining("Retry policy") });
    expect(await core.recallFor(CONN, PROMPT)).not.toBeNull();
    expect(core.calls).toHaveLength(4);
  });

  test("a brain that cannot be reached rests too", async () => {
    const core = loadCore({}, () => ({ latencyMs: 5, errorText: "brain unavailable" }));
    expect(await core.recallFor(CONN, PROMPT)).toEqual({ warn: expect.stringContaining("search failed") });
    expect(await core.recallFor(CONN, PROMPT)).toBeNull();
    expect(core.calls).toHaveLength(2);
  });

  test.each([
    ["what did we decide last time about retries", true],
    ["look at #228 again", true],
    ["아까 말한 설정을 보여줘", true],
    ["上次的方案是什么", true],
    ["fix typo in README line 3", false],
    ["add a unit test for parseConfig", false],
  ])("when_needed mode: %s", async (prompt, isSearched) => {
    const core = loadCore({ mode: "when_needed" }, healthy);
    await core.recallFor(CONN, prompt);
    expect(core.calls.length > 0).toBe(isSearched);
  });
});

describe("saving a session page", () => {
  const SLUG = "sessions/omp/2026-12-18/abc";
  const settle = () => Bun.sleep(15);

  async function save(answer: (call: Call, attempt: number) => Answer) {
    const attempts = new Map<string, number>();
    const core = loadCore({}, (call) => {
      const attempt = (attempts.get(call.name) ?? 0) + 1;
      attempts.set(call.name, attempt);
      return answer(call, attempt);
    });
    const errors: string[] = [];
    core.makePageWriter()(CONN, SLUG, "page body", (msg) => errors.push(msg));
    await settle();
    return { ...core, errors, puts: core.calls.filter((call) => call.name === "put_page") };
  }

  test("a save that timed out is sent again with the same request_id and the same content", async () => {
    const run = await save((_call, attempt) => (attempt === 1 ? { isTimeout: true } : { result: { revision: "r2" } }));
    expect(run.puts).toHaveLength(2);
    expect(run.puts[1].args).toEqual(run.puts[0].args);
    expect(typeof run.puts[0].args.request_id).toBe("string");
    expect(run.errors).toEqual([]);
  });

  test("a server error is sent again once, a second failure is reported", async () => {
    const recovered = await save((_call, attempt) => (attempt === 1 ? { status: 503 } : { result: { revision: "r2" } }));
    expect(recovered.puts).toHaveLength(2);
    expect(recovered.errors).toEqual([]);
    const failed = await save(() => ({ status: 503 }));
    expect(failed.puts).toHaveLength(2);
    expect(failed.errors).toEqual([expect.stringContaining("HTTP 503")]);
  });

  test("write_pending is a write that is still committing: not reported, and the same content is not sent again", async () => {
    const pending = JSON.stringify({ error: "write_pending", code: "write_pending", message: "accepted, still committing" });
    const core = loadCore({}, () => ({ errorText: pending }));
    const errors: string[] = [];
    const write = core.makePageWriter();
    write(CONN, SLUG, "page body", (msg) => errors.push(msg));
    await settle();
    expect(core.calls.filter((call) => call.name === "put_page")).toHaveLength(2);
    write(CONN, SLUG, "page body", (msg) => errors.push(msg));
    await settle();
    expect(core.calls).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  test("an error that sending again cannot fix (bad request) is reported at once", async () => {
    const run = await save(() => ({ errorText: JSON.stringify({ error: "invalid_slug", code: "invalid_slug" }) }));
    expect(run.puts).toHaveLength(1);
    expect(run.errors).toEqual([expect.stringContaining("invalid_slug")]);
  });

  test("the next save of the page is a new write: another request_id, and the revision of the last one", async () => {
    const core = loadCore({}, () => ({ result: { revision: "r1" } }));
    const write = core.makePageWriter();
    write(CONN, SLUG, "first", () => {});
    write(CONN, SLUG, "second", () => {});
    await settle();
    const puts = core.calls.filter((call) => call.name === "put_page");
    expect(puts).toHaveLength(2);
    expect(puts[1].args.request_id).not.toBe(puts[0].args.request_id);
    expect(puts[1].args.expected_revision).toBe("r1");
  });
});
