import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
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

/** Distinct loopback ports the OS hands out, so parallel `bun test` runs never race for a fixed number. */
export async function freeLoopbackPorts(count: number): Promise<number[]> {
  // All listeners stay open until every port is taken, so the same port is not returned twice.
  const servers = await Promise.all(
    Array.from({ length: count }, () => new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
      const server = createServer().once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve(server));
    })),
  );
  const ports = servers.map((server) => (server.address() as AddressInfo).port);
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  return ports;
}
