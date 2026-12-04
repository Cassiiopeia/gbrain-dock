import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { applyPlan, fileState, jsonState, blockState, planRemoveFromReceipt } from "../src/harness/executor.ts";
import { readReceipt, receiptPath } from "../src/harness/receipts.ts";
import type { HarnessCtx, Plan, Target } from "../src/harness/types.ts";

function setup() {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-exec-"));
  const ctx = makeCtx({ home, apply: true });
  const hctx: HarnessCtx = { ...ctx, mcp: { url: "http://127.0.0.1:3999/mcp", token: "tok-123456" }, gbrain: { locate: () => null, run: async () => ({ exitCode: 1, stdout: "", stderr: "", json: null }) } };
  const root = join(home, ".omp", "agent");
  mkdirSync(root, { recursive: true });
  const target: Target = { harness: "omp", id: ".omp", label: "omp", root };
  return { home, hctx, root, target };
}
const plan = (target: Target, steps: Plan["steps"], operation: Plan["operation"] = "install"): Plan => ({ harness: "omp", target, operation, steps, warnings: [] });

describe("executor", () => {
  test("install, re-run, modified detection and removal", async () => {
    const { hctx, root, target } = setup();
    const mcp = join(root, "mcp.json");
    writeFileSync(mcp, JSON.stringify({ mcpServers: { other: { command: "x" } } }, null, "\t"));
    const agents = join(root, "AGENTS.md");
    writeFileSync(agents, "# mine\n");
    const ext = join(root, "extensions", "gbrain-dock.ts");
    const steps: Plan["steps"] = [
      { op: "json_set", path: mcp, pointer: ["mcpServers", "gbrain"], value: { type: "http", url: "u" }, item: "mcp_entry", summary: "" },
      { op: "block_upsert", path: agents, id: "rules", style: "html", body: "rule 1", item: "instructions", summary: "" },
      { op: "file_write", path: ext, content: "export default 1;\n", item: "ext", summary: "" },
    ];
    const r1 = await applyPlan(hctx, plan(target, steps));
    expect(r1.results.map((r) => r.outcome)).toEqual(["written", "written", "written"]);
    expect(JSON.parse(readFileSync(mcp, "utf8")).mcpServers.other).toEqual({ command: "x" });
    expect(readFileSync(mcp, "utf8")).toContain("\t");
    const rec = readReceipt(hctx.stateDir, "omp", root);
    expect(fileState(rec, ext)).toBe("managed");
    expect(jsonState(rec, mcp, ["mcpServers", "gbrain"])).toBe("managed");
    expect(blockState(rec, agents, "rules")).toBe("managed");

    const r2 = await applyPlan(hctx, plan(target, steps));
    expect(r2.results.map((r) => r.outcome)).toEqual(["unchanged", "unchanged", "unchanged"]);

    writeFileSync(ext, "export default 2;\n");
    const r3 = await applyPlan(hctx, plan(target, [{ ...steps[2], content: "export default 3;\n" } as any]));
    expect(r3.results[0].outcome).toBe("skipped_modified");
    expect(fileState(readReceipt(hctx.stateDir, "omp", root), ext)).toBe("modified");

    const rm = await applyPlan(hctx, planRemoveFromReceipt(hctx, target));
    expect(rm.results.map((r) => r.outcome).sort()).toEqual(["kept_modified", "removed", "removed"]);
    expect(existsSync(ext)).toBe(true);
    expect(readFileSync(agents, "utf8")).toBe("# mine\n");
    expect(JSON.parse(readFileSync(mcp, "utf8")).mcpServers.gbrain).toBeUndefined();
    expect(readReceipt(hctx.stateDir, "omp", root)).toBeNull();
  });

  test("foreign items are refused and left untouched", async () => {
    const { hctx, root, target } = setup();
    const ext = join(root, "extensions", "gbrain-memory.ts");
    mkdirSync(join(root, "extensions"), { recursive: true });
    writeFileSync(ext, "user version\n");
    const mcp = join(root, "mcp.json");
    const mcpText = JSON.stringify({ mcpServers: { gbrain: { url: "old" } } });
    writeFileSync(mcp, mcpText);
    const install: Plan["steps"] = [
      { op: "file_write", path: ext, content: "managed\n", item: "ext", summary: "" },
      { op: "json_set", path: mcp, pointer: ["mcpServers", "gbrain"], value: { url: "new" }, item: "mcp", summary: "" },
    ];
    const r1 = await applyPlan(hctx, plan(target, install));
    expect(r1.results.map((r) => r.outcome)).toEqual(["skipped_foreign", "skipped_foreign"]);
    expect(readFileSync(ext, "utf8")).toBe("user version\n");
    expect(readFileSync(mcp, "utf8")).toBe(mcpText);
    expect(r1.backupDir).toBeNull();
    expect(readReceipt(hctx.stateDir, "omp", root)).toBeNull();
  });

  test("a legacy receipt with adopted/previous fields is restored on remove", async () => {
    const { home, hctx, root, target } = setup();
    const ext = join(root, "extensions", "gbrain-memory.ts");
    const mcp = join(root, "mcp.json");
    const agents = join(root, "AGENTS.md");
    writeFileSync(agents, "# mine\n");
    const install: Plan["steps"] = [
      { op: "file_write", path: ext, content: "managed\n", item: "ext", summary: "" },
      { op: "json_set", path: mcp, pointer: ["mcpServers", "gbrain"], value: { url: "new" }, item: "mcp", summary: "" },
      { op: "block_upsert", path: agents, id: "rules", style: "html", body: "rule 1", item: "instructions", summary: "" },
    ];
    await applyPlan(hctx, plan(target, install));
    const backup = join(home, "ext-original.ts");
    writeFileSync(backup, "user version\n");
    const legacy = readReceipt(hctx.stateDir, "omp", root)!;
    for (const item of legacy.items as any[]) {
      if (item.kind === "file") item.adopted = { backup, sha256: "x" };
      if (item.kind === "json") item.previous = { url: "old" };
      if (item.kind === "block") item.adopted = { backup, original: "## user rules\n" };
    }
    writeFileSync(receiptPath(hctx.stateDir, "omp", root), JSON.stringify(legacy));

    const rm = await applyPlan(hctx, planRemoveFromReceipt(hctx, target));
    expect(rm.results.map((r) => r.outcome)).toEqual(["restored", "restored", "restored"]);
    expect(readFileSync(ext, "utf8")).toBe("user version\n");
    expect(JSON.parse(readFileSync(mcp, "utf8")).mcpServers.gbrain).toEqual({ url: "old" });
    expect(readFileSync(agents, "utf8")).toContain("## user rules\n");
    expect(readFileSync(agents, "utf8")).not.toContain("rule 1");
    expect(readReceipt(hctx.stateDir, "omp", root)).toBeNull();
  });

  test("invalid JSON is never rewritten", async () => {
    const { hctx, root, target } = setup();
    const mcp = join(root, "mcp.json");
    writeFileSync(mcp, "{ broken");
    const r = await applyPlan(hctx, plan(target, [{ op: "json_set", path: mcp, pointer: ["mcpServers", "gbrain"], value: 1, item: "m", summary: "" }]));
    expect(r.results[0].outcome).toBe("skipped_invalid");
    expect(readFileSync(mcp, "utf8")).toBe("{ broken");
  });
});
