import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Ctx } from "../src/core/context.ts";
import { listModels } from "../src/core/llm-models.ts";

test("the Ollama list is the downloaded chat models of the given server, without a key", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "gd-ollama-list-"));
  const asked: string[] = [];
  const fake = (async (url: string | URL | Request) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ models: [{ name: "gemma3:4b" }, { name: "nomic-embed-text:latest" }] }));
  }) as typeof fetch;
  const list = await listModels({ stateDir } as Ctx, { provider: "ollama", baseUrl: "http://10.0.0.2:11434/" }, { fetch: fake });
  expect(asked).toEqual(["http://10.0.0.2:11434/api/tags"]);
  expect(list.models).toEqual(["gemma3:4b"]);
  rmSync(stateDir, { recursive: true, force: true });
});
