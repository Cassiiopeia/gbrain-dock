// "Use gbrain-dock's brain": a tool's own gbrain entry is replaced only when the user names the profile, after a backup,
// and Restore puts the original back. No automatic path (apply over every profile, sync) ever changes such an entry.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { harnessCommand } from "../src/commands/harness.ts";
import { mcpUrl, type Ctx } from "../src/core/context.ts";
import { setSecret } from "../src/core/secrets.ts";
import { readReceipt } from "../src/harness/receipts.ts";
import { fakeGbrain, tempCtx } from "./engine-helpers.ts";

const DOCK_TOKEN = "gbrain_dock_token_0123456789";
const OWN_TOKEN = "gbrain_own_token_abcdefghij";
const OWN_ENTRY = { type: "http", url: "http://127.0.0.1:41999/mcp", headers: { Authorization: `Bearer ${OWN_TOKEN}` } };
const gbrain = () => fakeGbrain(() => ({}), false);

interface StatusTarget {
  target: { id: string; root: string };
  connection: string;
  otherBrain: { port: number | null } | null;
  canReplaceOwnEntry: boolean;
  replacedOriginal: { path: string; backup: string; isBackupPresent: boolean } | null;
}
interface ApplyData {
  results: { backupDir: string | null; results: { outcome: string; detail?: string }[] }[];
}

/** Where each tool keeps its own gbrain entry, and how the fixture creates the profile. */
const TOOLS = [
  { harness: "claude-code", entryFile: (home: string) => join(home, ".claude.json"), root: (home: string) => join(home, ".claude"), entry: OWN_ENTRY, prepare: (home: string) => mkdirSync(join(home, ".claude"), { recursive: true }) },
  { harness: "cursor", entryFile: (home: string) => join(home, ".cursor", "mcp.json"), root: (home: string) => join(home, ".cursor"), entry: { url: OWN_ENTRY.url, headers: OWN_ENTRY.headers }, prepare: (home: string) => mkdirSync(join(home, ".cursor"), { recursive: true }) },
  { harness: "antigravity", entryFile: (home: string) => join(home, ".gemini", "config", "mcp_config.json"), root: (home: string) => join(home, ".gemini"), entry: { serverUrl: OWN_ENTRY.url, headers: OWN_ENTRY.headers }, prepare: (home: string) => mkdirSync(join(home, ".gemini", "config"), { recursive: true }) },
  { harness: "omp", entryFile: (home: string) => join(home, ".omp", "agent", "mcp.json"), root: (home: string) => join(home, ".omp", "agent"), entry: OWN_ENTRY, prepare: (home: string) => mkdirSync(join(home, ".omp", "agent", "extensions"), { recursive: true }) },
] as const;

/** A temp home with the dock's token stored and one tool whose file holds the user's own gbrain entry next to other settings. */
async function setupTool(tool: (typeof TOOLS)[number]) {
  const ctx = tempCtx({ apply: true });
  await setSecret(ctx, "mcp-token", DOCK_TOKEN);
  tool.prepare(ctx.home);
  const file = tool.entryFile(ctx.home);
  mkdirSync(join(file, ".."), { recursive: true });
  const original = JSON.stringify({ numStartups: 7, mcpServers: { other: { command: "x" }, gbrain: tool.entry } }, null, "\t") + "\n";
  writeFileSync(file, original);
  const profile = tool.root(ctx.home);
  const named = { harness: tool.harness, profile };
  return { ctx, file, original, profile, named };
}

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8")) as { numStartups: number; mcpServers: Record<string, unknown> };
const planOnly = (ctx: Ctx): Ctx => ({ ...ctx, apply: false });

async function statusOf(ctx: Ctx, harness: string): Promise<StatusTarget> {
  const status = await harnessCommand(planOnly(ctx), { action: "status", harness }, { gbrain: gbrain() });
  return (status.data as { harnesses: { targets: StatusTarget[] }[] }).harnesses[0].targets[0];
}

describe.each(TOOLS)("$harness: replace the tool's own gbrain entry", (tool) => {
  test("a run over every profile never changes the entry", async () => {
    const { ctx, file, original } = await setupTool(tool);
    await harnessCommand(ctx, { action: "apply", harness: tool.harness }, { gbrain: gbrain() });
    await harnessCommand(ctx, { action: "apply", harness: tool.harness, onlyConnected: true }, { gbrain: gbrain() });
    expect(readFileSync(file, "utf8")).toBe(original);
    expect((await statusOf(ctx, tool.harness)).canReplaceOwnEntry).toBe(true);
  });

  test("without a named profile replace is refused", async () => {
    const { ctx, file, original } = await setupTool(tool);
    await expect(harnessCommand(ctx, { action: "replace", harness: tool.harness }, { gbrain: gbrain() })).rejects.toThrow("needs the profile you chose");
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  test("the plan shows the replace without printing a token and writes nothing", async () => {
    const { ctx, file, original, named } = await setupTool(tool);
    const plan = await harnessCommand(planOnly(ctx), { action: "replace", ...named }, { gbrain: gbrain() });
    expect(plan.code).toBe("plan");
    const text = JSON.stringify(plan.data);
    expect(text).toContain("json_replace");
    expect(text).not.toContain(DOCK_TOKEN);
    expect(text).not.toContain(OWN_TOKEN);
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  test("replace backs the file up, swaps only the entry, and restore puts the original back", async () => {
    const { ctx, file, original, named } = await setupTool(tool);

    const replaced = await harnessCommand(ctx, { action: "replace", ...named }, { gbrain: gbrain() });
    expect(replaced.code).toBe("applied");
    const outcomes = (replaced.data as ApplyData).results.flatMap((result) => result.results.map((step) => step.outcome));
    expect(outcomes).toContain("replaced");

    // Only mcpServers.gbrain changed: gbrain-dock's address and token; the other settings and the file's indentation stayed
    const after = readJson(file);
    expect(after.numStartups).toBe(7);
    expect(after.mcpServers.other).toEqual({ command: "x" });
    expect(JSON.stringify(after.mcpServers.gbrain)).toContain(mcpUrl(ctx));
    expect(JSON.stringify(after.mcpServers.gbrain)).toContain(DOCK_TOKEN);
    expect(JSON.stringify(after.mcpServers.gbrain)).not.toContain(OWN_TOKEN);
    expect(readFileSync(file, "utf8")).toContain('\n\t"numStartups"');

    // The original is in a time-stamped backup only the owner can read, and the receipt points at it
    const status = await statusOf(ctx, tool.harness);
    const backup = status.replacedOriginal?.backup ?? "";
    expect(backup).toContain(join(ctx.stateDir, "backups"));
    expect(readFileSync(backup, "utf8")).toBe(original);
    if (process.platform !== "win32") expect(statSync(backup).mode & 0o077).toBe(0);
    expect(status).toMatchObject({ connection: "gbrain-dock", otherBrain: null, canReplaceOwnEntry: false, replacedOriginal: { path: file, isBackupPresent: true } });
    expect(readReceipt(ctx.stateDir, tool.harness, status.target.root)?.items.some((item) => item.kind === "json" && item.replaced?.backup === backup)).toBe(true);

    // Restore: the user's own entry is back, byte for byte of that entry, and nothing else moved
    const restored = await harnessCommand(ctx, { action: "restore", ...named }, { gbrain: gbrain() });
    expect(restored.code).toBe("applied");
    expect(readJson(file).mcpServers.gbrain).toEqual(tool.entry);
    expect(readJson(file).mcpServers.other).toEqual({ command: "x" });
    expect(readJson(file).numStartups).toBe(7);
    const back = await statusOf(ctx, tool.harness);
    expect(back).toMatchObject({ replacedOriginal: null, canReplaceOwnEntry: true });
    expect(back.otherBrain).not.toBeNull();
  });

  test("a later dock update keeps the way back, and turning the tool off also brings the entry back", async () => {
    const { ctx, file, named } = await setupTool(tool);
    await harnessCommand(ctx, { action: "replace", ...named }, { gbrain: gbrain() });
    const before = (await statusOf(ctx, tool.harness)).replacedOriginal;
    await harnessCommand(ctx, { action: "apply", ...named }, { gbrain: gbrain() });
    expect((await statusOf(ctx, tool.harness)).replacedOriginal).toEqual(before);
    await harnessCommand(ctx, { action: "remove", ...named }, { gbrain: gbrain() });
    expect(readJson(file).mcpServers.gbrain).toEqual(tool.entry);
  });

  test("if the backup is gone, turning the tool off removes gbrain-dock's entry and says so", async () => {
    const { ctx, file, named } = await setupTool(tool);
    await harnessCommand(ctx, { action: "replace", ...named }, { gbrain: gbrain() });
    const status = await statusOf(ctx, tool.harness);
    rmSync(status.replacedOriginal!.backup);
    expect((await statusOf(ctx, tool.harness)).replacedOriginal?.isBackupPresent).toBe(false);
    const removed = await harnessCommand(ctx, { action: "remove", ...named }, { gbrain: gbrain() });
    expect((removed.data as ApplyData).results.flatMap((result) => result.results).some((step) => step.outcome === "removed" && step.detail?.includes("is gone"))).toBe(true);
    expect(readJson(file).mcpServers.gbrain).toBeUndefined();
    expect(readJson(file).mcpServers.other).toEqual({ command: "x" });
  });

  test("restore with nothing replaced says so and changes nothing", async () => {
    const { ctx, file, original, named } = await setupTool(tool);
    await expect(harnessCommand(ctx, { action: "restore", ...named }, { gbrain: gbrain() })).rejects.toThrow("has not replaced an entry of yours");
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  test("an invalid file is never rewritten", async () => {
    const { ctx, file, named } = await setupTool(tool);
    writeFileSync(file, "{ not json");
    await harnessCommand(ctx, { action: "replace", ...named }, { gbrain: gbrain() });
    expect(readFileSync(file, "utf8")).toBe("{ not json");
    expect(existsSync(join(ctx.stateDir, "backups"))).toBe(false);
  });
});

describe("tools that cannot take over their own entry", () => {
  test("Codex keeps its table untouched and replace says why", async () => {
    const ctx = tempCtx({ apply: true });
    await setSecret(ctx, "mcp-token", DOCK_TOKEN);
    const codexHome = join(ctx.home, ".codex");
    mkdirSync(codexHome, { recursive: true });
    const config = '[mcp_servers.gbrain]\nurl = "http://127.0.0.1:41999/mcp"\n';
    writeFileSync(join(codexHome, "config.toml"), config);
    await expect(harnessCommand(ctx, { action: "replace", harness: "codex", profile: codexHome }, { gbrain: gbrain() })).rejects.toThrow("does not replace this tool's own gbrain entry");
    expect(readFileSync(join(codexHome, "config.toml"), "utf8")).toBe(config);
    const status = await statusOf(ctx, "codex");
    expect(status.canReplaceOwnEntry).toBe(false);
  });

  test("a profile whose entry is by hand-edit after a replace is kept, not overwritten", async () => {
    const { ctx, file, named } = await setupTool(TOOLS[1]);
    await harnessCommand(ctx, { action: "replace", ...named }, { gbrain: gbrain() });
    const edited = readJson(file);
    edited.mcpServers.gbrain = { url: "http://127.0.0.1:5555/mcp" };
    writeFileSync(file, JSON.stringify(edited, null, "\t") + "\n");
    await harnessCommand(ctx, { action: "remove", ...named }, { gbrain: gbrain() });
    expect(readJson(file).mcpServers.gbrain).toEqual({ url: "http://127.0.0.1:5555/mcp" });
  });
});
