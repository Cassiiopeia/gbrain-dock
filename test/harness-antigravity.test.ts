import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import type { GbrainRunner } from "../src/core/gbrain.ts";
import { antigravityModule } from "../src/harness/antigravity.ts";
import { applyPlan, describePlan } from "../src/harness/executor.ts";
import { readReceipt } from "../src/harness/receipts.ts";
import type { HarnessCtx } from "../src/harness/types.ts";

const URL = "http://127.0.0.1:3999/mcp";
const TOKEN = "tok-test-abcdef123456";
const gbrain: GbrainRunner = { locate: () => null, run: async () => ({ exitCode: 1, stdout: "", stderr: "", json: null }) };
const canonical = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
const outcomes = (r: { results: { outcome: string }[] }) => r.results.map((x) => x.outcome);

function setup(opts: { token?: string | null; mcp?: string; legacy?: string; marker?: boolean; rules?: string } = {}) {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-agy-"));
  const hctx: HarnessCtx = { ...makeCtx({ home, apply: true }), mcp: { url: URL, token: opts.token === undefined ? TOKEN : opts.token }, gbrain };
  const root = join(home, ".gemini");
  mkdirSync(join(root, "config"), { recursive: true }); // Gemini CLI or user scripts: not a marker by itself
  if (opts.marker !== false) mkdirSync(join(root, "antigravity"), { recursive: true });
  if (opts.mcp) writeFileSync(join(root, "config", "mcp_config.json"), opts.mcp);
  if (opts.legacy) writeFileSync(join(root, "antigravity", "mcp_config.json"), opts.legacy);
  if (opts.rules) writeFileSync(join(root, "GEMINI.md"), opts.rules);
  return { home, hctx, root, mcp: join(root, "config", "mcp_config.json"), rules: join(root, "GEMINI.md"), target: antigravityModule.detect(hctx)[0] };
}

describe("antigravity harness", () => {
  test("detect needs an Antigravity marker, not just ~/.gemini", () => {
    expect(setup({ marker: false }).target).toBeUndefined();
    expect(setup().target.id).toBe("default");
  });

  test("detect: macOS and Windows app data folders count for the default profile; ~/.gemini-NAME profiles need their own marker", () => {
    for (const parts of [["Library", "Application Support", "Antigravity"], ["AppData", "Roaming", "Antigravity"]]) {
      const s = setup({ marker: false });
      mkdirSync(join(s.home, ...parts), { recursive: true });
      expect(antigravityModule.detect(s.hctx).map((t) => t.root)).toEqual([s.root]);
    }
    const s = setup();
    mkdirSync(join(s.home, ".gemini-work", "antigravity"), { recursive: true });
    mkdirSync(join(s.home, ".gemini-cli"), { recursive: true });
    const targets = antigravityModule.detect(s.hctx);
    expect(targets.map((t) => t.id)).toEqual(["default", ".gemini-work"]);
    expect(targets[1].root).toBe(join(s.home, ".gemini-work"));
  });

  test("install writes serverUrl entry and the GEMINI.md block next to existing content; remove restores both", async () => {
    const mcp = canonical({ mcpServers: { other: { serverUrl: "https://x.example/mcp" } } });
    const s = setup({ mcp, rules: "# mine\n" });
    const st = await antigravityModule.status(s.hctx, s.target);
    expect(st.connection).toBe("not_connected");
    expect(st.verification).toBe("unverified");

    const plan = await antigravityModule.plan(s.hctx, s.target, "install");
    expect(plan.steps.map((x) => x.op)).toEqual(["json_set", "block_upsert"]);
    expect(JSON.stringify(describePlan(plan))).not.toContain(TOKEN);
    expect(outcomes(await applyPlan(s.hctx, plan))).toEqual(["written", "written"]);
    const doc = JSON.parse(readFileSync(s.mcp, "utf8"));
    expect(doc.mcpServers.gbrain).toEqual({ serverUrl: URL, headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(doc.mcpServers.other).toBeDefined();
    expect(readFileSync(s.rules, "utf8")).toContain("# mine");
    expect(readFileSync(s.rules, "utf8")).toContain("GBrain");
    expect((await antigravityModule.status(s.hctx, s.target)).connection).toBe("gbrain-dock");
    expect((await antigravityModule.plan(s.hctx, s.target, "install")).steps.every((x) => x.op === "skip")).toBe(true);

    await applyPlan(s.hctx, await antigravityModule.plan(s.hctx, s.target, "remove"));
    expect(readFileSync(s.mcp, "utf8")).toBe(mcp);
    expect(readFileSync(s.rules, "utf8")).toBe("# mine\n");
    expect(readReceipt(s.hctx.stateDir, "antigravity", s.root)).toBeNull();
  });

  test("the older antigravity/mcp_config.json is used only when the new path does not exist", async () => {
    const s = setup({ legacy: canonical({ mcpServers: {} }) });
    const plan = await antigravityModule.plan(s.hctx, s.target, "install");
    await applyPlan(s.hctx, plan);
    expect(JSON.parse(readFileSync(join(s.root, "antigravity", "mcp_config.json"), "utf8")).mcpServers.gbrain.serverUrl).toBe(URL);
    expect(existsSync(s.mcp)).toBe(false);
    const both = setup({ legacy: canonical({}), mcp: canonical({}) });
    await applyPlan(both.hctx, await antigravityModule.plan(both.hctx, both.target, "install"));
    expect(JSON.parse(readFileSync(both.mcp, "utf8")).mcpServers.gbrain.serverUrl).toBe(URL);
  });

  test("a gbrain entry the user wrote and an invalid config are never overwritten", async () => {
    const foreign = canonical({ mcpServers: { gbrain: { serverUrl: "https://mine.example/mcp" } } });
    const s = setup({ mcp: foreign });
    const plan = await antigravityModule.plan(s.hctx, s.target, "install");
    expect(plan.steps[0].op).toBe("skip");
    await applyPlan(s.hctx, plan);
    expect(readFileSync(s.mcp, "utf8")).toBe(foreign);
    expect((await antigravityModule.status(s.hctx, s.target)).connection).toBe("user");

    const bad = setup({ mcp: "{ not json" });
    expect((await antigravityModule.plan(bad.hctx, bad.target, "install")).steps[0].op).toBe("skip");
    await applyPlan(bad.hctx, await antigravityModule.plan(bad.hctx, bad.target, "install"));
    expect(readFileSync(bad.mcp, "utf8")).toBe("{ not json");
  });

  test("a hand-edited entry stays; no token writes no MCP entry; gbrain's own rules block is kept", async () => {
    const s = setup();
    await applyPlan(s.hctx, await antigravityModule.plan(s.hctx, s.target, "install"));
    const doc = JSON.parse(readFileSync(s.mcp, "utf8"));
    doc.mcpServers.gbrain.headers.Authorization = "Bearer changed";
    writeFileSync(s.mcp, canonical(doc));
    expect((await antigravityModule.status(s.hctx, s.target)).connection).toBe("modified");
    expect((await antigravityModule.plan(s.hctx, s.target, "install")).steps[0].op).toBe("skip");

    const none = setup({ token: null, rules: "<!-- gbrain:brain-first:begin -->\nx\n<!-- gbrain:brain-first:end -->\n" });
    const steps = (await antigravityModule.plan(none.hctx, none.target, "install")).steps;
    expect(steps.map((x) => x.op)).toEqual(["skip", "skip"]);
  });
});
