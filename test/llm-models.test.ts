import { describe, expect, test } from "bun:test";
import { chatModelIds, listModels, suggestModel } from "../src/core/llm-models.ts";
import { jsonResponse, tempCtx } from "./engine-helpers.ts";

const row = (id: string, created: number) => ({ id, created, object: "model" });
const LIST = { data: [row("text-embedding-3-small", 10), row("whisper-1", 9), row("tts-1", 8), row("dall-e-3", 7), row("omni-moderation-latest", 6), row("gpt-4o-realtime-preview", 5), row("gpt-4o-audio-preview", 4), row("gpt-4o-mini", 100), row("gpt-4o-mini-2024-07-18", 90), row("gpt-4.1", 300), row("gpt-4.1-mini", 250), row("gpt-5-mini", 400)] };

describe("model list", () => {
  test("keeps chat models only, drops dated snapshots of listed models, newest first", () => {
    expect(chatModelIds(LIST)).toEqual(["gpt-5-mini", "gpt-4.1", "gpt-4.1-mini", "gpt-4o-mini"]);
  });

  test("suggests gpt-4.1-mini when present, else the first entry, else null", () => {
    expect(suggestModel(chatModelIds(LIST))).toBe("gpt-4.1-mini");
    expect(suggestModel(["o9-x", "o8-y"])).toBe("o9-x");
    expect(suggestModel([])).toBeNull();
  });

  test("asks {base}/models with the key and reports plain codes for 401 and network failures", async () => {
    const ctx = tempCtx();
    const seen: { url: string; auth: string | null }[] = [];
    const ok = async (url: string, init?: RequestInit) => (seen.push({ url, auth: new Headers(init?.headers).get("authorization") }), jsonResponse(LIST));
    const result = await listModels(ctx, { provider: "openai", apiKey: "sk-test" }, { fetch: ok as never });
    expect(seen).toEqual([{ url: "https://api.openai.com/v1/models", auth: "Bearer sk-test" }]);
    expect(result).toMatchObject({ suggested: "gpt-4.1-mini", source: "live" });

    const refused = async () => new Response("{}", { status: 401 });
    await expect(listModels(ctx, { provider: "openai", apiKey: "bad" }, { fetch: refused as never })).rejects.toMatchObject({ code: "llm_unauthorized" });
    const down = async () => Promise.reject(new TypeError("connect ECONNREFUSED"));
    await expect(listModels(ctx, { provider: "openai", apiKey: "sk-test" }, { fetch: down as never })).rejects.toMatchObject({ code: "llm_unreachable" });
    await expect(listModels(ctx, { provider: "openai-compatible", apiKey: "k" }, { fetch: ok as never })).rejects.toMatchObject({ code: "bad_request" });
  });
});
