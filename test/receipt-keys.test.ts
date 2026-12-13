import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import { applyPlan, jsonState, planRemoveFromReceipt } from "../src/harness/executor.ts";
import { readReceipt, receiptPath, scrubReceipts } from "../src/harness/receipts.ts";
import type { HarnessCtx, Plan, Target } from "../src/harness/types.ts";

const KEY = "plain-access-key-123";
const value = { url: "http://team.test/mcp", headers: { Authorization: `Bearer ${KEY}` } };

function setup() {
  const home = mkdtempSync(join(tmpdir(), "dock-keys-"));
  const ctx = makeCtx({ home, apply: true });
  mkdirSync(ctx.stateDir, { recursive: true });
  const hctx: HarnessCtx = { ...ctx, mcp: { url: "http://127.0.0.1:3999/mcp", token: null }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: {} }) } };
  const file = join(home, "mcp.json");
  const target: Target = { harness: "omp", id: "default", label: "default", root: join(home, ".omp") };
  const set = (entry: unknown): Plan => ({ harness: "omp", target, operation: "install", warnings: [], steps: [{ op: "json_set", path: file, pointer: ["mcpServers", "gbrain"], value: entry, item: "mcp_entry", summary: "" }] });
  const receiptText = () => readFileSync(receiptPath(ctx.stateDir, "omp", target.root), "utf8");
  return { home, ctx, hctx, file, target, set, receiptText };
}

test("a receipt keeps no access key, still sees hand edits and removes the entry", async () => {
  const { home, ctx, hctx, file, target, set, receiptText } = setup();
  try {
    writeFileSync(file, "{}");
    await applyPlan(hctx, set(value));
    expect(receiptText()).not.toContain(KEY);
    const state = () => jsonState(readReceipt(ctx.stateDir, "omp", target.root), file, ["mcpServers", "gbrain"]);
    // Key order in the file does not matter.
    writeJsonAtomic(file, { mcpServers: { gbrain: { headers: value.headers, url: value.url } } });
    expect(state()).toBe("managed");
    writeJsonAtomic(file, { mcpServers: { gbrain: { ...value, url: "http://edited.test/mcp" } } });
    expect(state()).toBe("modified");
    writeJsonAtomic(file, { mcpServers: { gbrain: value } });
    await applyPlan(hctx, planRemoveFromReceipt(hctx, target));
    expect(readFileSync(file, "utf8")).not.toContain(KEY);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a receipt from an older version is rewritten without its key, and a backup is owner-only", async () => {
  const { home, ctx, hctx, file, target, set, receiptText } = setup();
  try {
    writeJsonAtomic(file, { mcpServers: { gbrain: value } });
    const items = [{ kind: "json", item: "mcp_entry", path: file, pointer: ["mcpServers", "gbrain"], value }];
    writeJsonAtomic(receiptPath(ctx.stateDir, "omp", target.root), { schema: 1, harness: "omp", target: "default", root: target.root, dockVersion: "0.7.0", writtenAt: "", backupDir: null, items });
    scrubReceipts(ctx.stateDir);
    expect(receiptText()).not.toContain(KEY);
    await applyPlan(hctx, set({ ...value, url: "http://moved.test/mcp" }));
    expect(readFileSync(file, "utf8")).toContain("moved.test");
    if (process.platform !== "win32") {
      const backups = join(ctx.stateDir, "backups");
      const copies = readdirSync(backups, { recursive: true }).map((name) => join(backups, String(name))).filter((path) => statSync(path).isFile());
      expect(copies.map((path) => statSync(path).mode & 0o777)).toEqual([0o600]);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
