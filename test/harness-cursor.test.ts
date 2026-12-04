import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import type { GbrainRunner } from "../src/core/gbrain.ts";
import { applyPlan, describePlan } from "../src/harness/executor.ts";
import { cursorModule } from "../src/harness/cursor.ts";
import { readReceipt } from "../src/harness/receipts.ts";
import type { HarnessCtx } from "../src/harness/types.ts";

const URL = "http://127.0.0.1:3999/mcp";
const TOKEN = "tok-test-abcdef123456";

const gbrain: GbrainRunner = { locate: () => null, run: async () => ({ exitCode: 1, stdout: "", stderr: "", json: null }) };

function setup(opts: { token?: string | null; mcp?: string | null; cursorDir?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-cursor-"));
  const ctx = makeCtx({ home, apply: true });
  const hctx: HarnessCtx = { ...ctx, mcp: { url: URL, token: opts.token === undefined ? TOKEN : opts.token }, gbrain };
  const root = join(home, ".cursor");
  if (opts.cursorDir !== false) mkdirSync(root, { recursive: true });
  const mcp = join(root, "mcp.json");
  if (opts.mcp) writeFileSync(mcp, opts.mcp);
  const [target] = cursorModule.detect(hctx);
  return { home, hctx, root, mcp, target };
}

const outcomes = (r: { results: { outcome: string }[] }) => r.results.map((x) => x.outcome);
const canonical = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

describe("cursor harness", () => {
  test("detect needs ~/.cursor", () => {
    expect(setup({ cursorDir: false }).target).toBeUndefined();
    expect(setup().target.root.endsWith(".cursor")).toBe(true);
  });

  test("fresh install adds mcpServers.gbrain next to other servers; remove takes it out again", async () => {
    const original = canonical({ mcpServers: { other: { command: "npx", args: ["x"] } } });
    const s = setup({ mcp: original });
    const st = await cursorModule.status(s.hctx, s.target);
    expect(st.connection).toBe("not_connected");
    expect(st.verification).toBe("mcp_only");
    expect(st.notes.join(" ")).toContain("rules");

    const plan = await cursorModule.plan(s.hctx, s.target, "install");
    expect(plan.steps.map((x) => x.op)).toEqual(["json_set"]);
    expect(JSON.stringify(describePlan(plan))).not.toContain(TOKEN);
    const r = await applyPlan(s.hctx, plan);
    expect(outcomes(r)).toEqual(["written"]);
    const doc = JSON.parse(readFileSync(s.mcp, "utf8"));
    expect(doc.mcpServers.gbrain).toEqual({ url: URL, headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(doc.mcpServers.other).toEqual({ command: "npx", args: ["x"] });
    expect((await cursorModule.status(s.hctx, s.target)).connection).toBe("gbrain-dock");
    expect((await cursorModule.plan(s.hctx, s.target, "install")).steps[0].op).toBe("skip");

    const rm = await applyPlan(s.hctx, await cursorModule.plan(s.hctx, s.target, "remove"));
    expect(outcomes(rm)).toEqual(["removed"]);
    expect(readFileSync(s.mcp, "utf8")).toBe(original);
    expect(readReceipt(s.hctx.stateDir, "cursor", s.root)).toBeNull();
  });

  test("no mcp.json yet: install creates it", async () => {
    const s = setup();
    const r = await applyPlan(s.hctx, await cursorModule.plan(s.hctx, s.target, "install"));
    expect(outcomes(r)).toEqual(["written"]);
    expect(JSON.parse(readFileSync(s.mcp, "utf8")).mcpServers.gbrain.url).toBe(URL);
  });

  test("foreign entry: status reports it, install and remove leave it byte-identical", async () => {
    const original = canonical({ mcpServers: { gbrain: { url: "http://127.0.0.1:3131/mcp", headers: { Authorization: "Bearer user-own-token-000" } }, other: { command: "x" } } });
    const s = setup({ mcp: original });
    const st = await cursorModule.status(s.hctx, s.target);
    expect(st.connection).toBe("user");
    expect(st.findings[0]).toMatchObject({ owner: "user", state: "foreign" });
    expect(JSON.stringify(st)).not.toContain("user-own-token-000");

    const install = await cursorModule.plan(s.hctx, s.target, "install");
    expect(install.steps[0].op).toBe("skip");
    await applyPlan(s.hctx, install);
    expect(readFileSync(s.mcp, "utf8")).toBe(original);

    expect((await cursorModule.status(s.hctx, s.target)).findings[0]).toMatchObject({ owner: "user", state: "foreign" });

    const rm = await applyPlan(s.hctx, await cursorModule.plan(s.hctx, s.target, "remove"));
    expect(outcomes(rm)).toEqual([]);
    expect(readFileSync(s.mcp, "utf8")).toBe(original);
  });

  test("an entry edited after install is reported modified and kept on remove", async () => {
    const s = setup();
    await applyPlan(s.hctx, await cursorModule.plan(s.hctx, s.target, "install"));
    const doc = JSON.parse(readFileSync(s.mcp, "utf8"));
    doc.mcpServers.gbrain.url = "http://elsewhere/mcp";
    writeFileSync(s.mcp, canonical(doc));
    expect((await cursorModule.status(s.hctx, s.target)).connection).toBe("modified");
    expect((await cursorModule.plan(s.hctx, s.target, "install")).steps[0].op).toBe("skip");
    const rm = await applyPlan(s.hctx, await cursorModule.plan(s.hctx, s.target, "remove"));
    expect(outcomes(rm)).toEqual(["kept_modified"]);
    expect(JSON.parse(readFileSync(s.mcp, "utf8")).mcpServers.gbrain.url).toBe("http://elsewhere/mcp");
  });

  test("invalid JSON is never touched", async () => {
    const s = setup({ mcp: "{ broken" });
    const st = await cursorModule.status(s.hctx, s.target);
    expect(st.findings[0].state).toBe("other");
    const plan = await cursorModule.plan(s.hctx, s.target, "install");
    expect(plan.steps[0].op).toBe("skip");
    await applyPlan(s.hctx, plan);
    expect(readFileSync(s.mcp, "utf8")).toBe("{ broken");
  });

  test("no MCP token: skipped with a reason; lookalike entries are reported", async () => {
    const s = setup({ token: null, mcp: canonical({ mcpServers: { "gbrain-local": { url: URL } } }) });
    const plan = await cursorModule.plan(s.hctx, s.target, "install");
    expect(plan.steps[0].op).toBe("skip");
    expect((plan.steps[0] as { reason: string }).reason).toContain("token");
    const st = await cursorModule.status(s.hctx, s.target);
    expect(st.findings.some((f) => f.item === "mcp_other" && f.detail?.includes("gbrain-local"))).toBe(true);
    expect(existsSync(join(s.hctx.stateDir, "receipts"))).toBe(false);
  });
});
