// What the screen shows about the user's own gbrain: found read-only, no secret kept, and what a separate start would create.

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import type { Ctx } from "../src/core/context.ts";
import { findExistingGbrain } from "../src/onboarding/existing-gbrain.ts";
import { planSeparateStart } from "../src/onboarding/existing-gbrain-separate.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";


/** The user's brain in a Postgres database at `url`, as on a PC whose gbrain talks to a shared database. */
function homeWithPostgresBrain(url: string): Ctx {
  const ctx = homeWithGbrain({ isUserInstalled: true });
  writeFileSync(join(ctx.home, ".gbrain", "config.json"), JSON.stringify({ engine: "postgres", database_url: url }));
  return ctx;
}

const noInUse = async () => false;

describe("finding the user's own gbrain", () => {

  test("a gbrain gbrain-dock installed is not 'found': nothing to ask", async () => {
    const view = await findExistingGbrain(homeWithGbrain({ isUserInstalled: false }), { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect(view).toMatchObject({ isFound: false, isPending: false, brain: null, backgroundJobs: [], connectedTools: [] });
  });

  test("looking changes nothing: the user's files are byte for byte the same", async () => {
    const ctx = homeWithPostgresBrain("postgresql://me@127.0.0.1:5432/brain");
    const claudeJson = join(ctx.home, ".claude.json");
    writeFileSync(claudeJson, JSON.stringify({ mcpServers: { gbrain: { url: "http://127.0.0.1:3134/mcp" } } }));
    const before = [readFileSync(claudeJson, "utf8"), readFileSync(join(ctx.home, ".gbrain", "config.json"), "utf8")];
    await findExistingGbrain(ctx, { listProcesses: async () => [], inUse: noInUse, readScheduledTasks: async () => null });
    expect([readFileSync(claudeJson, "utf8"), readFileSync(join(ctx.home, ".gbrain", "config.json"), "utf8")]).toEqual(before);
  });
});

describe("what 'start a separate new gbrain' would create", () => {
  test("the brain folder is gbrain-dock's own, never the user's folder, and the port is not one the user's server holds", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    const configuredPort = ctx.config.port;
    const plan = await planSeparateStart(ctx, [configuredPort, configuredPort + 1], async (port) => port === configuredPort + 2);
    expect(plan.brainHome).toBe(join(ctx.stateDir, "brain-home"));
    expect(plan.brainHome.startsWith(join(ctx.home, ".gbrain") + sep)).toBe(false);
    expect([configuredPort, configuredPort + 1, configuredPort + 2]).not.toContain(plan.port);
  });

});
