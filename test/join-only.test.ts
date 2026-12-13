import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isJoinOnly } from "../src/brains/brains.ts";
import { brainConfigPath, brainDir } from "../src/core/brain.ts";
import { makeCtx } from "../src/core/context.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";

test("join-only is a team brain without a local store, and ends once a store exists", () => {
  const home = mkdtempSync(join(tmpdir(), "dock-only-"));
  try {
    const ctx = makeCtx({ home });
    mkdirSync(ctx.stateDir, { recursive: true });
    expect(isJoinOnly(ctx)).toBe(false);
    writeJsonAtomic(join(ctx.stateDir, "config.json"), { teamBrains: [{ id: "team", name: "Team", url: "http://team.test/mcp", enabled: true }] });
    expect(isJoinOnly(ctx)).toBe(true);
    mkdirSync(brainDir(ctx), { recursive: true });
    writeFileSync(brainConfigPath(ctx), JSON.stringify({ engine: "postgres" }));
    expect(isJoinOnly(ctx)).toBe(false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
