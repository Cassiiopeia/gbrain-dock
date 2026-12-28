import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { applyPlan } from "../src/harness/executor.ts";
import { narrowMcpFiles, readReceipt } from "../src/harness/receipts.ts";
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

  test("invalid JSON is never rewritten", async () => {
    const { hctx, root, target } = setup();
    const mcp = join(root, "mcp.json");
    writeFileSync(mcp, "{ broken");
    const r = await applyPlan(hctx, plan(target, [{ op: "json_set", path: mcp, pointer: ["mcpServers", "gbrain"], value: 1, item: "m", summary: "" }]));
    expect(r.results[0].outcome).toBe("skipped_invalid");
    expect(readFileSync(mcp, "utf8")).toBe("{ broken");
  });

  test.skipIf(process.platform === "win32")("a rewrite keeps permissions and links; a new token file is owner-only", async () => {
    const { hctx, root, target } = setup();
    const mode = (path: string) => statSync(path).mode & 0o777;
    const set = (path: string, value: string) => applyPlan(hctx, plan(target, [{ op: "json_set", item: "mcp_entry", path, pointer: ["mcpServers", value], value: { token: value }, summary: "s" }]));
    for (const [name, before] of [["private.json", 0o600], ["shared.json", 0o644], ["readonly.json", 0o400]] as const) {
      const path = join(root, name);
      writeFileSync(path, "{}");
      chmodSync(path, before);
      await set(path, name);
      expect(mode(path)).toBe(before);
      expect(readFileSync(path, "utf8")).toContain(name);
    }
    const created = join(root, "new.json");
    await set(created, "new");
    expect(mode(created)).toBe(0o600);
    for (const [link, real, isThere] of [["link.json", "real.json", true], ["dangling.json", "later.json", false]] as const) {
      if (isThere) writeFileSync(join(root, real), "{}", { mode: 0o600 });
      symlinkSync(real, join(root, link));
      await set(join(root, link), link);
      expect(lstatSync(join(root, link)).isSymbolicLink()).toBe(true);
      expect(existsSync(join(root, real))).toBe(true);
      expect(mode(join(root, real))).toBe(0o600);
    }
  });

  test.skipIf(process.platform === "win32")("start narrows only files that hold the MCP entry Dock wrote", async () => {
    const { hctx, root, target } = setup();
    const mcp = join(root, "mcp.json");
    const other = join(root, "notes.md");
    const users = join(root, "users.json");
    await applyPlan(hctx, plan(target, [
      { op: "json_set", item: "mcp_entry", path: mcp, pointer: ["mcpServers", "gbrain"], value: { token: "t" }, summary: "s" },
      { op: "file_write", item: "instructions_block", path: other, content: "hello", summary: "s" },
    ]));
    writeFileSync(users, "{}");
    for (const path of [mcp, other, users]) chmodSync(path, 0o644);
    expect(narrowMcpFiles(hctx.stateDir)).toBe(1);
    expect(statSync(mcp).mode & 0o777).toBe(0o600);
    expect(statSync(other).mode & 0o777).toBe(0o644);
    expect(statSync(users).mode & 0o777).toBe(0o644);
    expect(narrowMcpFiles(hctx.stateDir)).toBe(0);
  });
});
