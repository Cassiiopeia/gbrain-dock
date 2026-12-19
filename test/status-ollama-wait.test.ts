// #250: a /status read does not hang behind an Ollama that is restarting or slow.

import { expect, test } from "bun:test";
import { probeOllamaWithinWait } from "../src/commands/status.ts";

const tags = JSON.stringify({ models: [{ name: "nomic-embed-text:latest" }] });

test("a slow Ollama is answered with the last known probe after the wait, and the probe still lands", async () => {
  const url = "http://127.0.0.1:19999";
  const quick = await probeOllamaWithinWait(url, "nomic-embed-text", { fetch: async () => new Response(tags), waitMs: 200 });
  expect(quick.reachable).toBe(true);
  const slowFetch = () => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(tags)), 600));
  const startedAt = Date.now();
  const whileSlow = await probeOllamaWithinWait(url, "nomic-embed-text", { fetch: slowFetch, waitMs: 100 });
  expect(Date.now() - startedAt).toBeLessThan(450);
  expect(whileSlow.reachable).toBe(true);
});

test("without any earlier answer a slow Ollama shows as not reachable", async () => {
  const hang = () => new Promise<Response>(() => {});
  const probe = await probeOllamaWithinWait("http://127.0.0.1:19998", "nomic-embed-text", { fetch: hang, waitMs: 50 });
  expect(probe).toEqual({ reachable: false, model: false, models: [] });
});
