import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { harnessCommand, resolveProfilePath } from "../src/commands/harness.ts";
import { makeCtx, type Ctx } from "../src/core/context.ts";
import type { GbrainRunner } from "../src/core/gbrain.ts";
import { isHarnessOptedOut, markHarnessTargetsSeen, readHarnessChoices, setHarnessChoice, targetsToConnect } from "../src/harness/choices.ts";
import type { HarnessCtx } from "../src/harness/types.ts";
import { mapHarnessStatus } from "../src/ui/engine-adapter.ts";
import { createMockAdapter } from "../src/ui/mock/store.ts";

const PROFILES = [".omp", ".ompb", ".ompc"];
const noGbrain: GbrainRunner = { locate: () => null, run: async () => ({ exitCode: 1, stdout: "", stderr: "", json: null }) };

function setup() {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-choices-"));
  for (const profile of PROFILES) mkdirSync(join(home, profile, "agent", "extensions"), { recursive: true });
  const ctx = (apply: boolean): Ctx => makeCtx({ home, apply });
  const hctx: HarnessCtx = { ...ctx(false), mcp: { url: "http://127.0.0.1:3999/mcp", token: null }, gbrain: noGbrain };
  const root = (profile: string) => join(home, profile, "agent");
  const extension = (profile: string) => join(root(profile), "extensions", "gbrain-memory.ts");
  return { home, ctx, hctx, root, extension };
}

const harness = (ctx: Ctx, args: Parameters<typeof harnessCommand>[1]) => harnessCommand(ctx, { harness: "omp", ...args }, { gbrain: noGbrain });

describe("per-profile apply and remove", () => {
  test("--profile apply and remove touch one profile and record the choice", async () => {
    const s = setup();
    // the profile path matches whatever the slash style or case
    const profileArg = s.root(".ompb").replace(/\\/g, "/").toUpperCase();
    const applied = await harness(s.ctx(true), { action: "apply", profile: profileArg });
    expect(applied.code).toBe("applied");
    expect(existsSync(s.extension(".ompb"))).toBe(true);
    expect(existsSync(s.extension(".omp"))).toBe(false);
    expect(existsSync(s.extension(".ompc"))).toBe(false);
    expect(readHarnessChoices(s.ctx(false).stateDir).choices).toEqual({ [`omp:${s.root(".ompb").replace(/\\/g, "/").toLowerCase()}`]: expect.objectContaining({ enabled: true }) });

    await harness(s.ctx(true), { action: "apply", target: ".omp" });
    const removed = await harness(s.ctx(true), { action: "remove", profile: s.root(".ompb") });
    expect(removed.code).toBe("applied");
    expect(existsSync(s.extension(".ompb"))).toBe(false);
    expect(readFileSync(s.extension(".omp"), "utf8")).toContain("gbrain-dock");
    expect(isHarnessOptedOut(s.ctx(false).stateDir, { harness: "omp", root: s.root(".ompb") })).toBe(true);
  });

  test("an unknown profile is an error and install is an alias of apply", async () => {
    const s = setup();
    const error = await harness(s.ctx(false), { action: "apply", profile: join(s.home, "nowhere") }).catch((e) => e);
    expect(error.code).toBe("unknown_target");
    const plan = await harness(s.ctx(false), { action: "install", profile: s.root(".omp") });
    expect(plan.code).toBe("plan");
    expect((plan.data as { plans: unknown[] }).plans).toHaveLength(1);
  });

  test("a run over every profile skips the opted-out one; naming it turns it back on", async () => {
    const s = setup();
    setHarnessChoice(s.ctx(false), { harness: "omp", root: s.root(".ompc") }, false);
    const bulk = await harness(s.ctx(true), { action: "apply" });
    expect((bulk.data as { optedOut: string[] }).optedOut).toEqual(["omp:.ompc"]);
    expect(existsSync(s.extension(".omp"))).toBe(true);
    expect(existsSync(s.extension(".ompc"))).toBe(false);

    await harness(s.ctx(true), { action: "apply", profile: s.root(".ompc") });
    expect(existsSync(s.extension(".ompc"))).toBe(true);
    expect(isHarnessOptedOut(s.ctx(false).stateDir, { harness: "omp", root: s.root(".ompc") })).toBe(false);
  });

  test("a bulk remove records no opt-outs; a named remove does", async () => {
    const s = setup();
    await harness(s.ctx(true), { action: "apply" });
    await harness(s.ctx(true), { action: "remove" });
    expect(existsSync(s.extension(".omp"))).toBe(false);
    for (const profile of PROFILES) expect(isHarnessOptedOut(s.ctx(false).stateDir, { harness: "omp", root: s.root(profile) })).toBe(false);

    await harness(s.ctx(true), { action: "remove", profile: s.root(".ompb") });
    expect(isHarnessOptedOut(s.ctx(false).stateDir, { harness: "omp", root: s.root(".ompb") })).toBe(true);
  });

  test("--profile takes ~, relative paths and %VAR%", async () => {
    const s = setup();
    const ctx = s.ctx(false);
    expect(resolveProfilePath(ctx, "~/.ompb/agent")).toBe(s.root(".ompb"));
    expect(resolveProfilePath(ctx, join(".ompb", "agent"))).toBe(resolve(".ompb", "agent"));
    process.env.GBRAIN_DOCK_TEST_PROFILE_HOME = s.home;
    try {
      expect(resolveProfilePath(ctx, "%GBRAIN_DOCK_TEST_PROFILE_HOME%/.ompc/agent")).toBe(s.root(".ompc"));
    } finally {
      delete process.env.GBRAIN_DOCK_TEST_PROFILE_HOME;
    }
    const applied = await harness(s.ctx(true), { action: "apply", profile: "~/.ompb/agent" });
    expect(applied.code).toBe("applied");
    expect(existsSync(s.extension(".ompb"))).toBe(true);
    expect(existsSync(s.extension(".omp"))).toBe(false);
  });

  test("status reports opted-out and new profiles", async () => {
    const s = setup();
    setHarnessChoice(s.ctx(false), { harness: "omp", root: s.root(".ompb") }, false);
    markHarnessTargetsSeen(s.ctx(false), [{ harness: "omp", root: s.root(".omp") }]);
    const status = await harness(s.ctx(false), { action: "status" });
    const targets = (status.data as { harnesses: { targets: { target: { id: string }; optedOut: boolean; isNew: boolean }[] }[] }).harnesses[0].targets;
    expect(targets.map((t) => [t.target.id, t.optedOut, t.isNew])).toEqual([
      [".omp", false, false],
      [".ompb", true, false],
      [".ompc", false, true],
    ]);
  });
});

describe("targetsToConnect", () => {
  test("skips opted-out profiles, flags new ones and includes a profile turned back on", () => {
    const s = setup();
    expect(targetsToConnect(s.hctx).filter((t) => t.module.id === "omp").map((t) => [t.target.id, t.isNew])).toEqual([
      [".omp", true],
      [".ompb", true],
      [".ompc", true],
    ]);
    setHarnessChoice(s.hctx, { harness: "omp", root: s.root(".ompb") }, false);
    markHarnessTargetsSeen(s.hctx, [{ harness: "omp", root: s.root(".omp") }]);
    expect(targetsToConnect(s.hctx).map((t) => [t.target.id, t.isNew])).toEqual([
      [".omp", false],
      [".ompc", true],
    ]);
    setHarnessChoice(s.hctx, { harness: "omp", root: s.root(".ompb").toUpperCase() }, true);
    expect(targetsToConnect(s.hctx).map((t) => t.target.id)).toEqual([".omp", ".ompb", ".ompc"]);
  });
});

describe("web UI toggle", () => {
  const target = (id: string) => ({ harness: "omp" as const, id, label: id, root: `C:/h/${id}` });

  test("the adapter derives the toggle from gbrain-dock's findings and the user's choice", () => {
    const items = mapHarnessStatus({
      mcpTokenStored: true,
      harnesses: [
        {
          id: "omp",
          label: "omp",
          detected: true,
          targets: [
            { target: target("on"), connection: "gbrain-dock", findings: [{ item: "mcp_entry", path: "a", owner: "gbrain-dock", state: "managed" }], verification: "verified", notes: [], optedOut: false, isNew: false },
            { target: target("off"), connection: "not_connected", findings: [{ item: "mcp_entry", path: "b", owner: "unknown", state: "absent" }], verification: "verified", notes: [], optedOut: true, isNew: false },
            { target: target("user"), connection: "user", findings: [{ item: "mcp_entry", path: "c", owner: "user", state: "foreign" }], verification: "verified", notes: [], isNew: true },
          ],
        },
      ],
    });
    expect(items.map((i) => [i.target.id, i.enabled, i.optedOut, i.isNew])).toEqual([
      ["on", true, false, false],
      ["off", false, true, false],
      ["user", false, false, true],
    ]);
  });

  test("the mock toggles like the engine: off records the opt-out, on clears it", async () => {
    const adapter = createMockAdapter();
    const before = await adapter.listHarnesses();
    expect(before.find((i) => i.target.id === "omp-lab")).toMatchObject({ enabled: false, optedOut: true });
    expect(before.find((i) => i.target.id === "default" && i.target.harness === "omp")).toMatchObject({ enabled: true, optedOut: false });

    const off = await adapter.applyHarness({ harness: "omp", targetId: "default", operation: "remove", confirmed: true });
    expect(off.item).toMatchObject({ enabled: false, optedOut: true, connection: "not_connected" });
    const on = await adapter.applyHarness({ harness: "omp", targetId: "omp-lab", operation: "install", confirmed: true });
    expect(on.item).toMatchObject({ enabled: true, optedOut: false, isNew: false, connection: "gbrain-dock" });
  });
});
