import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { installModel } from "../src/core/ollama-install.ts";

/** Ollama that lists nothing and fails the pull with `error`; `isLost` makes it stop answering after the pull. */
function fakeOllama(error: string, isLost = false) {
  let pulled = false;
  const asked: string[] = [];
  const fetch = (async (url: string | URL | Request) => {
    const path = String(url);
    asked.push(path);
    if (pulled && isLost) throw new Error("connection refused");
    if (path.endsWith("/api/pull")) {
      pulled = true;
      return new Response(`${JSON.stringify({ error })}\n`);
    }
    return new Response(JSON.stringify(path.endsWith("/api/version") ? { version: "0.40.0" } : { models: [] }));
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

test.each([
  ["pull model manifest: file does not exist", false, "model_not_found"],
  ["write /models/blobs/x: no space left on device", false, "disk_full"],
  ["unexpected EOF", true, "ollama_lost"],
] as const)("a chat model pull that failed with %s is reported without the registry download", async (error, isLost, code) => {
  const home = mkdtempSync(join(tmpdir(), "gd-chat-pull-"));
  const ctx = makeCtx({ home });
  ctx.config.ollama.embeddingModel = "smollm:135m";
  const ollama = fakeOllama(error, isLost);
  await expect(installModel(ctx, { fetch: ollama.fetch, isChatModel: true })).rejects.toMatchObject({ code });
  expect(ollama.asked.some((path) => path.includes("/manifests/"))).toBe(false);
  rmSync(home, { recursive: true, force: true });
});
