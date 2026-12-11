import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { CommandResult } from "../src/core/contract.ts";
import { harnessSyncPath, syncManagedHarnesses } from "../src/serve/harness-sync.ts";
import { tempCtx } from "./engine-helpers.ts";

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
