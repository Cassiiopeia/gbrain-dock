import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { applyPlan, describePlan, hasPlanWrites, type OfficialRunner } from "../src/harness/executor.ts";
import { claudeModule, toPosixPath } from "../src/harness/claude.ts";
import type { HarnessCtx, Target } from "../src/harness/types.ts";

const TOKEN = "tok-abcdef123456";
const ORCA = { matcher: "*", hooks: [{ type: "command", command: "C:\\Windows\\System32\\cmd.exe", args: ["/d", "/c", "C:\\Users\\x\\.orca\\agent-hooks\\orca-agent-hook.exe", "claude"], timeout: 10 }] };
const GB_HOOK = (sub: string) => ({ hooks: [{ type: "command", command: `env GBRAIN_SOURCE=default GBRAIN_HOOK_LANE=harness '/c/x/.gbrain/hook-launcher/gbrain-hook' '/c/x/.bun/bin/gbrain.exe' hook ${sub}`, timeout: 3, _gbrain: "bootstrap-harness-v1" }] });
const SETTINGS = JSON.stringify({ hooks: { PreToolUse: [ORCA], UserPromptSubmit: [ORCA, GB_HOOK("user-prompt")], SessionEnd: [GB_HOOK("session-end")] } }, null, 2);

function setup(opts: { token?: string | null; gbrainInstalled?: boolean; env?: Record<string, string> } = {}) {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-claude-"));
  const ctx = makeCtx({ home, apply: true });
  const calls: string[][] = [];
  const hctx: HarnessCtx = {
    ...ctx,
    env: { ...ctx.env, ...(opts.env ?? {}) },
    mcp: { url: "http://127.0.0.1:3999/mcp", token: opts.token === undefined ? TOKEN : opts.token },
    gbrain: {
      locate: () => (opts.gbrainInstalled ? { bun: "bun.exe", cli: "cli.ts" } : null),
      run: async (args) => {
        calls.push(args);
        return { exitCode: 0, stdout: "{}", stderr: "", json: {} };
      },
    },
  };
  if (opts.gbrainInstalled) {
    mkdirSync(join(home, ".bun", "bin"), { recursive: true });
    writeFileSync(join(home, ".bun", "bin", "gbrain.exe"), "");
  }
  // default profile: ~/.claude + ~/.claude.json (large, tab-indented, other keys)
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"), SETTINGS);
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ numStartups: 7, projects: { "D:/p": { allowedTools: [] } }, mcpServers: { other: { command: "x" } } }, null, "\t"));
  // second profile
  mkdirSync(join(home, ".claude-b"), { recursive: true });
  writeFileSync(join(home, ".claude-b", "settings.json"), SETTINGS);
  writeFileSync(join(home, ".claude-b", "CLAUDE.md"), "# my rules\n");
  return { home, hctx, calls };
}

const target = (hctx: HarnessCtx, id: string): Target => claudeModule.detect(hctx).find((t) => t.id === id)!;
const envs: (Record<string, string> | undefined)[] = [];
const runner = (calls: string[][]): OfficialRunner => async (argv, _m, env) => {
  calls.push(argv);
  envs.push(env);
  return { ok: true, detail: "ran" };
};

describe("claude-code install / remove", () => {
  test("install on two profiles, keeps indentation and other keys, hooks byte-identical, remove restores", async () => {
    const { home, hctx, calls } = setup({ gbrainInstalled: true });
    const ucDefault = join(home, ".claude.json");
    const ucB = join(home, ".claude-b", ".claude.json");
    const before = { def: readFileSync(ucDefault, "utf8"), sDef: readFileSync(join(home, ".claude", "settings.json"), "utf8"), sB: readFileSync(join(home, ".claude-b", "settings.json"), "utf8"), mdB: readFileSync(join(home, ".claude-b", "CLAUDE.md"), "utf8") };

    const tDef = target(hctx, "default");
    const tB = target(hctx, ".claude-b");
    const pDef = await claudeModule.plan(hctx, tDef, "install");
    // default profile is reachable by the official setup: delegated run, never maintenance
    const run = pDef.steps.find((s) => s.op === "run");
    expect(run).toMatchObject({ op: "run", maintenance: false });
    expect((run as any).argv).toEqual(["setup", "claude-code", "--instructions-only", "--json", "--gbrain-bin", toPosixPath(join(home, ".bun", "bin", "gbrain.exe"))]);
    expect((run as any).undoArgv).toContain("--remove");
    expect(JSON.stringify(describePlan(pDef))).not.toContain(TOKEN);

    const r1 = await applyPlan(hctx, pDef, runner(calls));
    expect(r1.results.map((r) => r.outcome)).toEqual(["written", "ran"]);
    const def = JSON.parse(readFileSync(ucDefault, "utf8"));
    expect(def.mcpServers.gbrain).toEqual({ type: "http", url: "http://127.0.0.1:3999/mcp", headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(def.mcpServers.other).toEqual({ command: "x" });
    expect(def.numStartups).toBe(7);
    expect(readFileSync(ucDefault, "utf8")).toContain("\n\t\"numStartups\"");

    expect(envs.at(-1)).toEqual({ CLAUDE_CONFIG_DIR: "", HOME: home });

    // .claude-b: the same official path, aimed at the profile folder
    const pB = await claudeModule.plan(hctx, tB, "install");
    expect(pB.steps.map((s) => s.op)).toEqual(["json_set", "run"]);
    expect((pB.steps[1] as any).env).toEqual({ CLAUDE_CONFIG_DIR: join(home, ".claude-b") });
    expect(describePlan(pB).steps[1].env).toEqual({ CLAUDE_CONFIG_DIR: join(home, ".claude-b") });
    const r2 = await applyPlan(hctx, pB, runner(calls));
    expect(r2.results.map((r) => r.outcome)).toEqual(["written", "ran"]);
    expect(envs.at(-1)).toEqual({ CLAUDE_CONFIG_DIR: join(home, ".claude-b") });
    // the mocked runner wrote nothing; simulate gbrain's block so the re-plan sees it
    writeFileSync(join(home, ".claude-b", "CLAUDE.md"), before.mdB + "\n<!-- gbrain:brain-first:begin -->\nrule\n<!-- gbrain:brain-first:end -->\n");

    const sB = await claudeModule.status(hctx, tB);
    expect(sB.connection).toBe("gbrain-dock");
    expect(sB.findings.find((f) => f.item === "mcp_entry")!.state).toBe("managed");

    // re-plan is up to date
    expect(hasPlanWrites(await claudeModule.plan(hctx, tB, "install"))).toBe(false);

    // remove
    const rmDef = await claudeModule.plan(hctx, tDef, "remove");
    const rr1 = await applyPlan(hctx, rmDef, runner(calls));
    expect(rr1.results.map((r) => r.outcome).sort()).toEqual(["ran", "removed"]);
    expect(calls.at(-1)).toContain("--remove");
    expect(envs.at(-1)).toEqual({ CLAUDE_CONFIG_DIR: "", HOME: home });
    const rr2 = await applyPlan(hctx, await claudeModule.plan(hctx, tB, "remove"), runner(calls));
    expect(rr2.results.map((r) => r.outcome).sort()).toEqual(["ran", "removed"]);
    expect(calls.at(-1)).toContain("--remove");
    expect(envs.at(-1)).toEqual({ CLAUDE_CONFIG_DIR: join(home, ".claude-b") });
    writeFileSync(join(home, ".claude-b", "CLAUDE.md"), before.mdB);

    expect(JSON.parse(readFileSync(ucDefault, "utf8"))).toEqual(JSON.parse(before.def));
    expect(readFileSync(join(home, ".claude-b", "CLAUDE.md"), "utf8")).toBe(before.mdB);
    // The profile file gbrain-dock created and nothing else lives in is removed with its entry.
    expect(existsSync(ucB)).toBe(false);
    // gbrain-dock never writes settings.json: other tools' hooks stay byte-identical throughout
    expect(readFileSync(join(home, ".claude", "settings.json"), "utf8")).toBe(before.sDef);
    expect(readFileSync(join(home, ".claude-b", "settings.json"), "utf8")).toBe(before.sB);
  });

});
