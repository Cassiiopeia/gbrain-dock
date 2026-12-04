import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import type { GbrainRun, GbrainRunner } from "../src/core/gbrain.ts";
import type { FetchLike } from "../src/serve/probes.ts";

/** The LLM choice every test home starts with (an OpenAI-compatible endpoint that only fakes answer). */
export const TEST_AI = { provider: "openai-compatible", baseUrl: "http://ai.test/v1", model: "test-model", chatModel: "openai:test-model", expansionModel: "openai:test-model" };

export function tempCtx(opts: { apply?: boolean; config?: Record<string, unknown> } = {}): Ctx {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-engine-"));
  const config = { ...(opts.config ?? {}) };
  config.ai = { ...TEST_AI, ...((config.ai as Record<string, unknown> | undefined) ?? {}) };
  mkdirSync(join(home, ".gbrain-dock"), { recursive: true });
  writeFileSync(join(home, ".gbrain-dock", "config.json"), JSON.stringify(config, null, 2));
  return makeCtx({ home, apply: opts.apply });
}

/** fetch stub: routes by URL prefix; unknown URLs fail like a closed port. */
export function fakeFetch(routes: Record<string, (url: string, init?: RequestInit) => Response | Promise<Response>>): FetchLike {
  return async (url, init) => {
    for (const [prefix, handler] of Object.entries(routes)) if (url.startsWith(prefix)) return handler(url, init);
    throw new TypeError(`connect ECONNREFUSED ${url}`);
  };
}

export const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Fake GbrainRunner: records calls and answers through a handler. */
export function fakeGbrain(handler: (args: string[]) => Partial<GbrainRun> | Promise<Partial<GbrainRun>>, located = true): GbrainRunner & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    locate: () => (located ? { bun: "bun", cli: "cli.ts" } : null),
    async run(args) {
      calls.push(args);
      const r = await handler(args);
      return { exitCode: 0, stdout: "", stderr: "", json: null, timedOut: false, ...r };
    },
  };
}
