import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { applyPlan, describePlan, hasPlanWrites, type OfficialRunner } from "../src/harness/executor.ts";
import { claudeModule, describeEntry, discoverProfiles, officialEnv, profileFor, scanSettings, toPosixPath } from "../src/harness/claude.ts";
import { gitShellPath } from "../src/harness/claude-profile.ts";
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

describe("claude-code detection", () => {
  test("default + .claude-* folders with markers only; user config location per profile", () => {
    const { home, hctx } = setup();
    mkdirSync(join(home, ".claude-empty"));
    writeFileSync(join(home, ".claude.json.backup"), "{}");
    mkdirSync(join(home, ".claude-c", "projects"), { recursive: true });
    const targets = claudeModule.detect(hctx);
    expect(targets.map((t) => t.id)).toEqual(["default", ".claude-b", ".claude-c"]);
    const d = profileFor(home, join(home, ".claude"));
    expect(d.userConfig).toBe(join(home, ".claude.json"));
    expect(d.envValue).toBeNull();
    const b = profileFor(home, join(home, ".claude-b"));
    expect(b.userConfig).toBe(join(home, ".claude-b", ".claude.json"));
    expect(b.envValue).toBe(join(home, ".claude-b"));
  });

  test("CLAUDE_CONFIG_DIR is ignored when isolated", () => {
    const { home, hctx } = setup();
    const extra = join(home, "elsewhere");
    mkdirSync(extra);
    writeFileSync(join(extra, "settings.json"), "{}");
    expect(discoverProfiles({ ...hctx, env: { ...hctx.env, CLAUDE_CONFIG_DIR: extra } }).length).toBe(2);
    expect(discoverProfiles({ ...hctx, isolated: false, env: { ...hctx.env, CLAUDE_CONFIG_DIR: extra } }).map((p) => p.configDir)).toContain(extra);
  });

  test("hooks are split into gbrain (official) and others", () => {
    const { home } = setup();
    const scan = scanSettings(join(home, ".claude", "settings.json"));
    expect(scan.gbrain.map((h) => `${h.event}:${h.sub}:${h.lane}:${h.marker}`)).toEqual(["UserPromptSubmit:user-prompt:harness:bootstrap-harness-v1", "SessionEnd:session-end:harness:bootstrap-harness-v1"]);
    expect(scan.others).toEqual({ orca: 2, user: 0 });
  });

  test("official runs are aimed at a profile through CLAUDE_CONFIG_DIR (empty = default)", () => {
    const { home, hctx } = setup();
    const inB = { ...hctx, env: { ...hctx.env, CLAUDE_CONFIG_DIR: join(home, ".claude-b") } };
    expect(officialEnv(inB, profileFor(home, join(home, ".claude")))).toMatchObject({ CLAUDE_CONFIG_DIR: "", HOME: home });
    expect(officialEnv(inB, profileFor(home, join(home, ".claude-b")))).toMatchObject({ CLAUDE_CONFIG_DIR: join(home, ".claude-b") });
    expect(toPosixPath("C:\\Users\\X\\.bun\\bin\\gbrain.exe")).toBe("/c/Users/X/.bun/bin/gbrain.exe");
  });
});

describe("gitShellPath", () => {
  const gitRoot = join("C:", "Program Files", "Git");
  const which = (onPath: Record<string, string>) => (name: string) => onPath[name] ?? null;
  test("Windows PATH with only Git\cmd gets Git\bin in front so gbrain setup finds sh", () => {
    const env = { Path: "C:\Windows;" + join(gitRoot, "cmd") };
    const result = gitShellPath(env, { platform: "win32", which: which({ git: join(gitRoot, "cmd", "git.exe") }), exists: (p) => p === join(gitRoot, "bin", "sh.exe") });
    expect(result).toEqual({ Path: `${join(gitRoot, "bin")};${env.Path}` });
  });
  test("nothing to add when sh is on PATH, Git is missing, or not on Windows", () => {
    expect(gitShellPath({ PATH: "x" }, { platform: "win32", which: which({ sh: "C:\sh.exe" }), exists: () => true })).toEqual({});
    expect(gitShellPath({ PATH: "x" }, { platform: "win32", which: which({}), exists: () => false })).toEqual({});
    expect(gitShellPath({ PATH: "x" }, { platform: "linux", which: which({}), exists: () => true })).toEqual({});
  });
});

describe("claude-code status", () => {
  test("absent entry, official hooks, other hooks, report-only items", async () => {
    const { home, hctx } = setup();
    mkdirSync(join(home, ".claude", "skills", "gbrain-shared-1"), { recursive: true });
    writeFileSync(join(home, ".claude", "CLAUDE.md"), "x\n<!-- gbrain:brain-first:begin -->\nrule\n<!-- gbrain:brain-first:end -->\n");
    const s = await claudeModule.status(hctx, target(hctx, "default"));
    const by = (item: string) => s.findings.filter((f) => f.item === item);
    expect(by("mcp_entry")[0].state).toBe("absent");
    expect(by("instructions_block")[0]).toMatchObject({ owner: "gbrain", state: "official" });
    expect(by("hooks").map((f) => f.state)).toEqual(["official", "official"]);
    expect(by("hooks_other")[0]).toMatchObject({ owner: "orca", state: "other" });
    expect(by("skill")[0].state).toBe("other");
    expect(s.connection).toBe("official");
    expect(s.verification).toBe("verified");
  });

  test("foreign entry is described without its token", async () => {
    const { home, hctx } = setup();
    const uc = join(home, ".claude-b", ".claude.json");
    writeFileSync(uc, JSON.stringify({ mcpServers: { gbrain: { type: "http", url: "http://127.0.0.1:3131/mcp", headers: { Authorization: "Bearer gbrain_SECRETSECRETSECRET1234" } } } }));
    const s = await claudeModule.status(hctx, target(hctx, ".claude-b"));
    const mcp = s.findings.find((f) => f.item === "mcp_entry")!;
    expect(mcp).toMatchObject({ owner: "user", state: "foreign" });
    expect(JSON.stringify(s)).not.toContain("SECRET");
    expect(s.connection).toBe("user");
  });
});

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

  test("a foreign entry is reported and left untouched by install and remove", async () => {
    const { home, hctx } = setup();
    const uc = join(home, ".claude.json");
    const foreign = { type: "http", url: "http://127.0.0.1:3131/mcp", headers: { Authorization: "Bearer gbrain_OWNERTOKEN000000000000" } };
    writeFileSync(uc, JSON.stringify({ numStartups: 1, mcpServers: { gbrain: foreign } }, null, 2));
    writeFileSync(join(home, ".claude", "CLAUDE.md"), "<!-- gbrain:brain-first:begin -->\nrule\n<!-- gbrain:brain-first:end -->\n");
    const before = readFileSync(uc, "utf8");
    const t = target(hctx, "default");

    const status = await claudeModule.status(hctx, t);
    expect(status.findings.find((f) => f.item === "mcp_entry")).toMatchObject({ owner: "user", state: "foreign" });
    expect(JSON.stringify(status)).not.toContain("OWNERTOKEN");

    const install = await claudeModule.plan(hctx, t, "install");
    expect(install.steps.every((s) => s.op === "skip")).toBe(true);
    const r = await applyPlan(hctx, install);
    expect(r.results.map((x) => x.outcome)).toEqual(["skipped", "skipped"]);
    expect(readFileSync(uc, "utf8")).toBe(before);

    const rm = await applyPlan(hctx, await claudeModule.plan(hctx, t, "remove"));
    expect(rm.results).toEqual([]);
    expect(readFileSync(uc, "utf8")).toBe(before);
  });

  test("token null skips the MCP entry; hand-edited entry is left alone", async () => {
    const { home, hctx } = setup({ token: null });
    const t = target(hctx, ".claude-b");
    const p = await claudeModule.plan(hctx, t, "install");
    expect(p.steps[0]).toMatchObject({ op: "skip", item: "mcp_entry" });
    await applyPlan(hctx, p);
    expect(existsSync(join(home, ".claude-b", ".claude.json"))).toBe(false);

    const withToken: HarnessCtx = { ...hctx, mcp: { ...hctx.mcp, token: TOKEN } };
    await applyPlan(withToken, await claudeModule.plan(withToken, t, "install"));
    const uc = join(home, ".claude-b", ".claude.json");
    const doc = JSON.parse(readFileSync(uc, "utf8"));
    doc.mcpServers.gbrain.url = "http://127.0.0.1:4000/mcp";
    writeFileSync(uc, JSON.stringify(doc));
    expect((await claudeModule.status(withToken, t)).connection).toBe("modified");
    const again = await claudeModule.plan(withToken, t, "install");
    expect(again.steps[0]).toMatchObject({ op: "skip", reason: "entry edited by hand since gbrain-dock wrote it" });
  });

  test("official undo targets the profile even when gbrain-dock runs from another profile's environment", async () => {
    const { home, hctx, calls } = setup({ gbrainInstalled: true });
    const t = target(hctx, "default");
    await applyPlan(hctx, await claudeModule.plan(hctx, t, "install"), runner(calls));
    const other: HarnessCtx = { ...hctx, env: { ...hctx.env, CLAUDE_CONFIG_DIR: join(home, ".claude-b") } };
    const rm = await claudeModule.plan(other, t, "remove");
    const undo = rm.steps.find((s) => s.item === "instructions_block")!;
    expect(undo).toMatchObject({ op: "run", env: { CLAUDE_CONFIG_DIR: "", HOME: home } });
    expect((undo as any).argv).toContain("--remove");
  });

  test("without gbrain installed gbrain-dock writes its own block", async () => {
    const { home, hctx } = setup();
    const t = target(hctx, ".claude-b");
    const p = await claudeModule.plan(hctx, t, "install");
    expect(p.steps.map((s) => s.op)).toEqual(["json_set", "block_upsert"]);
    await applyPlan(hctx, p);
    expect(readFileSync(join(home, ".claude-b", "CLAUDE.md"), "utf8")).toContain("<!-- gbrain-dock:brain-first:begin -->");
    expect(hasPlanWrites(await claudeModule.plan(hctx, t, "install"))).toBe(false);
    await applyPlan(hctx, await claudeModule.plan(hctx, t, "remove"));
    expect(readFileSync(join(home, ".claude-b", "CLAUDE.md"), "utf8")).toBe("# my rules\n");
  });

  test("describeEntry hides secrets", () => {
    expect(describeEntry({ type: "http", url: "http://u:p@h:1/mcp?token=abc", headers: { Authorization: "Bearer x" } })).toBe("http http://h:1/mcp; headers: Authorization");
    expect(describeEntry({ command: "C:\\bin\\gbrain.exe", args: ["serve"], env: { GBRAIN_HOME: "x" } })).toBe("stdio gbrain.exe serve; env: GBRAIN_HOME");
  });
});

describe("claude-code after a gbrain update (refreshOfficial)", () => {
  test("gbrain's setup runs again where gbrain-dock ran it; gbrain's block from the user's own setup is left alone", async () => {
    const { home, hctx, calls } = setup({ gbrainInstalled: true });
    const block = ["", "<!-- gbrain:brain-first:begin -->", "rule", "<!-- gbrain:brain-first:end -->", ""].join("\n");
    // default: gbrain-dock ran the official setup (receipt), gbrain wrote its block
    const tDef = target(hctx, "default");
    await applyPlan(hctx, await claudeModule.plan(hctx, tDef, "install"), runner(calls));
    writeFileSync(join(home, ".claude", "CLAUDE.md"), block);
    // .claude-b: the user ran gbrain setup themselves, gbrain-dock never did
    writeFileSync(join(home, ".claude-b", "CLAUDE.md"), ["# my rules", block].join("\n"));
    const tB = target(hctx, ".claude-b");

    expect(hasPlanWrites(await claudeModule.plan(hctx, tDef, "install"))).toBe(false);
    const refresh: HarnessCtx = { ...hctx, refreshOfficial: true };
    const pDef = await claudeModule.plan(refresh, tDef, "install");
    expect(pDef.steps.map((s) => s.op)).toEqual(["skip", "run"]);
    expect((pDef.steps[1] as any).argv.slice(0, 3)).toEqual(["setup", "claude-code", "--instructions-only"]);
    const pB = await claudeModule.plan(refresh, tB, "install");
    expect(pB.steps.find((s) => s.item === "instructions_block")).toMatchObject({ op: "skip", reason: "gbrain's own brain-first block is present" });
  });
});
