import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planTeamTools, syncTeamTools } from "../src/brains/tools.ts";
import { makeCtx } from "../src/core/context.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import { setSecret } from "../src/core/secrets.ts";
import { codexModule, mcpBlockBody } from "../src/harness/codex.ts";
import { setHarnessChoice } from "../src/harness/choices.ts";
import { applyPlan, planRemoveFromReceipt } from "../src/harness/executor.ts";
import type { HarnessCtx, Target } from "../src/harness/types.ts";

// Storing a secret starts a real PowerShell process: 4-5 s per test on a quiet PC, over the 5 s default on a busy one.
setDefaultTimeout(30_000);

const LOCAL = "http://127.0.0.1:3999/mcp";

test("a team brain is added to connected AI tools beside the local entry, and removed again", async () => {
  const home = mkdtempSync(join(tmpdir(), "dock-tools-"));
  try {
    const ctx = makeCtx({ home, apply: true });
    mkdirSync(ctx.stateDir, { recursive: true });
    const brains = (tools: boolean, enabled = true) => writeJsonAtomic(join(ctx.stateDir, "config.json"), { teamBrains: [{ id: "team", name: "Team", url: "http://team.test/mcp", enabled, tools }] });
    await setSecret(ctx, "brain-team-key", "team-key-123");

    const hctx: HarnessCtx = { ...ctx, mcp: { url: LOCAL, token: "local-token" }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: {} }) } };
    const claudeFile = join(home, ".claude.json");
    writeFileSync(claudeFile, JSON.stringify({ mcpServers: { other: { command: "x" } } }, null, 2));
    const codexRoot = join(home, ".codex");
    mkdirSync(codexRoot);
    const codexFile = join(codexRoot, "config.toml");
    writeFileSync(codexFile, 'model = "x"\n');

    // The local connections, written the way gbrain-dock's own install writes them (which leaves receipts).
    const claude: Target = { harness: "claude-code", id: "default", label: "default", root: join(home, ".claude") };
    const codex: Target = { harness: "codex", id: "default", label: "default", root: codexRoot };
    await applyPlan(hctx, { harness: "claude-code", target: claude, operation: "install", warnings: [], steps: [{ op: "json_set", path: claudeFile, pointer: ["mcpServers", "gbrain"], value: { url: LOCAL }, item: "mcp_entry", summary: "" }] });
    await applyPlan(hctx, { harness: "codex", target: codex, operation: "install", warnings: [], steps: [{ op: "block_upsert", path: codexFile, id: "mcp", style: "hash", body: mcpBlockBody(LOCAL, "local-token"), item: "mcp_entry", summary: "" }] });

    for (const harness of ["omp", "pi"] as const) {
      const file = join(home, `${harness}-mcp.json`);
      await applyPlan(hctx, { harness, target: { harness, id: "default", label: "default", root: join(home, harness) }, operation: "install", warnings: [], steps: [{ op: "json_set", path: file, pointer: ["mcpServers", "gbrain"], value: { url: LOCAL }, item: "mcp_entry", summary: "" }] });
    }
    const entry = (harness: string) => JSON.parse(readFileSync(join(home, `${harness}-mcp.json`), "utf8")).mcpServers["gbrain-team-team"];

    brains(false);
    expect(await planTeamTools(ctx)).toEqual([]);
    expect((await planTeamTools(ctx, { id: "team", tools: true })).map((change) => change.add)).toEqual(Array(4).fill(["gbrain-team-team"]));
    expect(readFileSync(claudeFile, "utf8")).not.toContain("gbrain-team");

    brains(true);
    const changes = await syncTeamTools(ctx);
    expect(changes.map((change) => change.problem)).toEqual(Array(4).fill(undefined));
    expect(entry("omp").url).toBe("http://team.test/mcp");
    // pi loads a team brain's tools on demand: only the local brain's core tools are declared up front.
    expect(entry("pi").exposure).toBe("deferred");
    expect(entry("pi").toolExposure).toBeUndefined();
    const claudeDoc = JSON.parse(readFileSync(claudeFile, "utf8"));
    expect(claudeDoc.mcpServers["gbrain-team-team"]).toEqual({ type: "http", url: "http://team.test/mcp", headers: { Authorization: "Bearer team-key-123" } });
    expect(claudeDoc.mcpServers.other).toEqual({ command: "x" });
    const codexDoc = Bun.TOML.parse(readFileSync(codexFile, "utf8")) as any;
    expect(Object.keys(codexDoc.mcp_servers).sort()).toEqual(["gbrain", "gbrain-team-team"]);
    expect(existsSync(join(ctx.stateDir, "backups"))).toBe(true);
    // A second run has nothing to do, and the tool's status does not call the entry someone else's.
    expect(await syncTeamTools(ctx)).toEqual([]);
    const status = await codexModule.status(hctx, codex);
    expect(status.findings.filter((finding) => finding.detail?.includes("gbrain-team"))).toEqual([]);

    // Switched off: the entries go, the rest of each file stays.
    brains(true, false);
    await syncTeamTools(ctx);
    expect(readFileSync(claudeFile, "utf8")).not.toContain("gbrain-team");
    expect(entry("omp")).toBeUndefined();
    expect(entry("pi")).toBeUndefined();
    expect(readFileSync(codexFile, "utf8")).not.toContain("gbrain-team");
    expect(readFileSync(codexFile, "utf8")).toContain("[mcp_servers.gbrain]");

    // Disconnecting the tool removes a team entry along with the local one.
    brains(true);
    await syncTeamTools(ctx);
    await applyPlan(hctx, planRemoveFromReceipt(hctx, claude));
    expect(Object.keys(JSON.parse(readFileSync(claudeFile, "utf8")).mcpServers)).toEqual(["other"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("with no local connection, offering a team store reaches the detected tools the user did not turn off", async () => {
  const home = mkdtempSync(join(tmpdir(), "dock-join-"));
  try {
    const ctx = makeCtx({ home, apply: true });
    mkdirSync(ctx.stateDir, { recursive: true });
    const brains = (tools: boolean) => writeJsonAtomic(join(ctx.stateDir, "config.json"), { teamBrains: [{ id: "team", name: "Team", url: "http://team.test/mcp", enabled: true, tools }] });
    await setSecret(ctx, "brain-team-key", "team-key-123");
    for (const dir of [".claude", ".codex", join(".omp", "agent"), join(".pi", "agent")]) mkdirSync(join(home, dir), { recursive: true });
    const hctx: HarnessCtx = { ...ctx, mcp: { url: LOCAL, token: null }, gbrain: { locate: () => null, run: async () => ({ exitCode: 0, stdout: "", stderr: "", json: {} }) } };
    setHarnessChoice(ctx, { harness: "pi", root: join(home, ".pi", "agent") }, false);
    const files = [join(home, ".claude.json"), join(home, ".codex", "config.toml"), join(home, ".omp", "agent", "mcp.json"), join(home, ".pi", "agent", "mcp.json")];
    const holding = () => files.map((file) => existsSync(file) && readFileSync(file, "utf8").includes("gbrain-team-team"));

    // Previewing the switch names the tools; an automatic run after it was saved reaches no new profile.
    brains(false);
    expect((await planTeamTools(ctx, { id: "team", tools: true })).map((change) => change.harness).sort()).toEqual(["claude-code", "codex", "omp"]);
    brains(true);
    expect(await syncTeamTools(ctx)).toEqual([]);

    const changes = await syncTeamTools(ctx, { isOffering: true });
    expect(changes.map((change) => change.problem)).toEqual([undefined, undefined, undefined]);
    expect(holding()).toEqual([true, true, true, false]);
    expect(await syncTeamTools(ctx, { isOffering: true })).toEqual([]);

    // Disconnecting one tool removes its entry for good; switching the store off removes the rest.
    const codex: Target = { harness: "codex", id: "default", label: "default", root: join(home, ".codex") };
    await applyPlan(hctx, planRemoveFromReceipt(hctx, codex));
    setHarnessChoice(ctx, codex, false);
    expect(await syncTeamTools(ctx, { isOffering: true })).toEqual([]);
    expect(holding()).toEqual([true, false, true, false]);
    brains(false);
    await syncTeamTools(ctx);
    expect(holding()).toEqual([false, false, false, false]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("an entry of the same name the user added is left alone", async () => {
  const home = mkdtempSync(join(tmpdir(), "dock-own-"));
  try {
    const ctx = makeCtx({ home, apply: true });
    mkdirSync(ctx.stateDir, { recursive: true });
    writeJsonAtomic(join(ctx.stateDir, "config.json"), { teamBrains: [{ id: "team", name: "Team", url: "http://team.test/mcp", enabled: true, tools: true }] });
    await setSecret(ctx, "brain-team-key", "team-key-123");
    mkdirSync(join(home, ".claude"));
    const own = JSON.stringify({ mcpServers: { "gbrain-team-team": { url: "http://mine.test" } } });
    writeFileSync(join(home, ".claude.json"), own);
    const [change] = await syncTeamTools(ctx, { isOffering: true });
    expect(change?.problem).toContain("not written by gbrain-dock");
    expect(readFileSync(join(home, ".claude.json"), "utf8")).toBe(own);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
