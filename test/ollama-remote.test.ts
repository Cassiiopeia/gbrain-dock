// A remote (shared) Ollama: gbrain-dock never downloads, starts or places models for it, it only checks it.

import { describe, expect, test } from "bun:test";
import { managesOllama } from "../src/core/config.ts";
import { installModel, installOllama } from "../src/core/ollama-install.ts";
import { modelStep } from "../src/onboarding/steps/model.ts";
import { ollamaStep } from "../src/onboarding/steps/ollama.ts";
import { networkPatch } from "../src/ui/engine-adapter.ts";
import { fakeFetch, jsonResponse, tempCtx } from "./engine-helpers.ts";

const REMOTE = "http://ollama.lan.test:11434";
const remoteCtx = () => tempCtx({ config: { ollama: { url: REMOTE, remote: true, manage: true, embeddingModel: "embeddinggemma" } } });

describe("remote Ollama", () => {
  test("is never managed, even with ollama.manage left on", () => {
    expect(managesOllama(remoteCtx().config)).toBe(false);
    expect(managesOllama(tempCtx({ config: { ollama: { manage: true } } }).config)).toBe(true);
  });

  test("an unreachable remote Ollama fails without any download", async () => {
    const seen: string[] = [];
    const fetch = async (url: string) => (seen.push(url), Promise.reject(new TypeError(`connect ECONNREFUSED ${url}`)));
    await expect(installOllama(remoteCtx(), { fetch, probeTimeoutMs: 50 })).rejects.toThrow("remote Ollama");
    expect(seen.every((url) => url.startsWith(REMOTE))).toBe(true);
  });

  test("a missing model is pulled only through the remote Ollama, never from the registry into this computer", async () => {
    const seen: string[] = [];
    const routes = fakeFetch({
      [`${REMOTE}/api/tags`]: () => jsonResponse({ models: [{ name: "other:latest" }] }),
      [`${REMOTE}/api/pull`]: () => new Response("forbidden", { status: 403 }),
    });
    const fetch = async (url: string, init?: RequestInit) => (seen.push(url), routes(url, init));
    await expect(installModel(remoteCtx(), { fetch, probeTimeoutMs: 50 })).rejects.toThrow("not on the remote Ollama");
    expect(seen.filter((url) => !url.startsWith(REMOTE))).toEqual([]);
  });

  test("onboarding steps report the remote address", async () => {
    const ctx = remoteCtx();
    const down = await ollamaStep.check(ctx);
    expect(down.ok).toBe(false);
    expect(down.detail).toContain(REMOTE);
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string) =>
      String(url).startsWith(`${REMOTE}/api/tags`) ? jsonResponse({ models: [{ name: "embeddinggemma:latest" }] }) : original(url)) as typeof fetch;
    try {
      expect(await ollamaStep.check(ctx)).toEqual({ ok: true, detail: `remote Ollama answering (${REMOTE})` });
      expect((await modelStep.check(ctx)).ok).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("the Settings form saves the address and the remote switch", () => {
    expect(networkPatch({ ollamaUrl: `${REMOTE}/`, ollamaRemote: true })).toEqual({ ollama: { url: REMOTE, remote: true } });
    expect(networkPatch({ ollamaUrl: "  " })).toEqual({});
  });
});
