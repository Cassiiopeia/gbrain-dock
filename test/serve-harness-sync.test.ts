import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ENGINE_TOKEN_HEADER, type CommandResult } from "../src/core/contract.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import { harnessSyncPath, syncManagedHarnesses } from "../src/serve/harness-sync.ts";
import { fakeFetch, tempCtx } from "./engine-helpers.ts";

const changed = { ok: true, code: "ok", data: { plans: [], results: [{ harness: "omp", target: "default", results: [{ item: "AGENTS.md", outcome: "updated" }] }] } } as unknown as CommandResult;

async function run(previousState: Record<string, unknown> | null, version: string) {
  const ctx = tempCtx();
  mkdirSync(ctx.stateDir, { recursive: true });
  if (previousState) writeFileSync(harnessSyncPath(ctx), JSON.stringify(previousState));
  const lines: string[] = [];
  await syncManagedHarnesses(ctx, { apply: async () => changed, log: (line) => lines.push(line), version });
  return { lines, state: JSON.parse(readFileSync(harnessSyncPath(ctx), "utf8")) as Record<string, unknown> };
}

describe("harness sync state", () => {
  test("records the version under appVersion", async () => {
    const { state } = await run(null, "1.2.3");
    expect(state.appVersion).toBe("1.2.3");
    expect(state).not.toHaveProperty("sgbVersion");
  });

  test("a state file written with the old sgbVersion key still names the previous version", async () => {
    const { lines, state } = await run({ schema: 1, sgbVersion: "1.0.0", renderHash: "x", at: "2026-01-01T00:00:00.000Z" }, "1.1.0");
    expect(lines.some((line) => line.includes("gbrain-dock 1.0.0 -> 1.1.0"))).toBe(true);
    expect(state.appVersion).toBe("1.1.0");
    expect(state).not.toHaveProperty("sgbVersion");
  });
});

describe("a settings change reaches the omp and pi files at once", () => {
  const ENGINE_TOKEN = "harness-sync-token-0123456789";

  /** Engine handler whose syncHarnesses records the contexts it is asked to sync with. */
  async function enginePutConfig(patch: Record<string, unknown>) {
    const ctx = tempCtx();
    // The last sync is on record, so only a changed render starts another
    await syncManagedHarnesses(ctx, { apply: async () => changed, log: () => {}, version: "1.0.0" });
    const synced: boolean[] = [];
    const handler = createEngineHandler({
      ctx,
      token: ENGINE_TOKEN,
      queue: new MaintenanceQueue(null),
      server: { snapshot: () => ({ state: "running", pid: 1, port: ctx.config.port, version: "0.0.0-test", lastError: null }) },
      fetch: fakeFetch({}),
      syncHarnesses: async (savedCtx) => {
        synced.push(savedCtx.config.capture.shouldSkipNonConversations);
      },
    });
    const response = await handler(new Request(`http://127.0.0.1:${ctx.config.uiPort}/api/v1/config`, { method: "PUT", headers: { [ENGINE_TOKEN_HEADER]: ENGINE_TOKEN, "content-type": "application/json", host: `127.0.0.1:${ctx.config.uiPort}` }, body: JSON.stringify(patch) }));
    expect(response.status).toBe(200);
    return synced;
  }

  test("a setting baked into the extension starts a sync with the new value", async () => {
    expect(await enginePutConfig({ capture: { shouldSkipNonConversations: false } })).toEqual([false]);
  });

  test("a setting the extension does not carry, or a value that did not change, starts none", async () => {
    expect(await enginePutConfig({ summarize: { retentionDays: 90 } })).toEqual([]);
    expect(await enginePutConfig({ capture: { shouldSkipNonConversations: true } })).toEqual([]);
  });
});
