import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import type { GbrainRunner } from "../src/core/gbrain.ts";
import { applyPlan, describePlan, type OfficialRunner } from "../src/harness/executor.ts";
import { codexModule, countServerHeaders, parseToml } from "../src/harness/codex.ts";
import { readReceipt } from "../src/harness/receipts.ts";
import type { HarnessCtx, Plan } from "../src/harness/types.ts";

const URL = "http://127.0.0.1:3999/mcp";
const TOKEN = "tok-test-abcdef123456";
const BRAIN_FIRST = "<!-- gbrain:brain-first:begin -->\nsearch the brain first\n<!-- gbrain:brain-first:end -->\n";

const ORCA_HOOKS = JSON.stringify(
  { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "C:/Users/x/.orca/agent-hooks/codex-hook.cmd", timeout: 10 }] }] } },
  null,
  2,
);

const BASE_CONFIG = [
  'model = "gpt-5"',
  "",
  "[projects.'C:\\Users\\x']",
  'trust_level = "trusted"',
  "",
  "[windows]",
  'sandbox = "elevated"',
  "",
].join("\n");

function mockGbrain(installed: boolean): GbrainRunner {
  return {
    locate: () => (installed ? { bun: "C:/bun.exe", cli: "C:/gbrain/src/cli.ts" } : null),
    run: async () => ({ exitCode: 0, stdout: "{}", stderr: "", json: {} }),
  };
}

function setup(opts: { token?: string | null; gbrain?: boolean; config?: string | null; hooks?: string | null } = {}) {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-codex-"));
  const ctx = makeCtx({ home, apply: true });
  const hctx: HarnessCtx = { ...ctx, mcp: { url: URL, token: opts.token === undefined ? TOKEN : opts.token }, gbrain: mockGbrain(opts.gbrain ?? true) };
  const root = join(home, ".codex");
  mkdirSync(root, { recursive: true });
  const config = join(root, "config.toml");
  const hooks = join(root, "hooks.json");
  const agents = join(root, "AGENTS.md");
  if (opts.config !== null) writeFileSync(config, opts.config ?? BASE_CONFIG);
  if (opts.hooks !== null) writeFileSync(hooks, opts.hooks ?? ORCA_HOOKS);
  const [target] = codexModule.detect(hctx);
  // Mock of gbrain setup codex --instructions-only [--remove]: edits AGENTS.md like gbrain does.
  const calls: string[][] = [];
  const runOfficial: OfficialRunner = async (argv) => {
    calls.push(argv);
    if (argv.includes("--remove")) writeFileSync(agents, (readFileSync(agents, "utf8") ?? "").replace(BRAIN_FIRST, ""));
    else writeFileSync(agents, BRAIN_FIRST);
    return { ok: true, detail: "ok" };
  };
  return { home, hctx, root, config, hooks, agents, target, calls, runOfficial };
}

const outcomes = (r: { results: { outcome: string }[] }) => r.results.map((x) => x.outcome);
const stepOps = (p: Plan) => p.steps.map((s) => s.op);

function expectValidSingleTable(text: string) {
  const parsed = parseToml(text);
  expect(parsed.ok).toBe(true);
  expect(countServerHeaders(text)).toBe(1);
  const server = (parsed as { value: any }).value.mcp_servers.gbrain;
  expect(server.url).toBe(URL);
  expect(server.http_headers.Authorization).toBe(`Bearer ${TOKEN}`);
}

describe("codex harness", () => {
  test("detect: ~/.codex only when it exists; CODEX_HOME ignored in isolated runs", () => {
    const home = mkdtempSync(join(tmpdir(), "gbrain-dock-codex-"));
    const ctx = makeCtx({ home, env: { CODEX_HOME: "C:/elsewhere" } });
    const hctx: HarnessCtx = { ...ctx, mcp: { url: URL, token: TOKEN }, gbrain: mockGbrain(true) };
    expect(codexModule.detect(hctx)).toEqual([]);
    mkdirSync(join(home, ".codex"));
    expect(codexModule.detect(hctx)[0].root).toBe(join(home, ".codex"));
  });

  test("fresh install writes a valid [mcp_servers.gbrain] block, runs gbrain's instructions setup, leaves Orca hooks", async () => {
    const s = setup();
    const before = await codexModule.status(s.hctx, s.target);
    expect(before.connection).toBe("not_connected");
    expect(before.findings.find((f) => f.owner === "orca")?.state).toBe("other");

    const plan = await codexModule.plan(s.hctx, s.target, "install");
    expect(stepOps(plan)).toEqual(["block_upsert", "run"]);
    const run = plan.steps[1] as Extract<Plan["steps"][number], { op: "run" }>;
    expect(run.argv).toEqual(["setup", "codex", "--instructions-only", "--json"]);
    expect(run.undoArgv).toEqual(["setup", "codex", "--instructions-only", "--remove", "--json"]);
    expect(JSON.stringify(describePlan(plan))).not.toContain(TOKEN);

    const r = await applyPlan(s.hctx, plan, s.runOfficial);
    expect(outcomes(r)).toEqual(["written", "ran"]);
    const text = readFileSync(s.config, "utf8");
    expectValidSingleTable(text);
    expect(text.startsWith(BASE_CONFIG)).toBe(true);
    expect(text).toContain("# >>> gbrain-dock:mcp >>>");
    expect(readFileSync(s.hooks, "utf8")).toBe(ORCA_HOOKS);

    const after = await codexModule.status(s.hctx, s.target);
    expect(after.connection).toBe("gbrain-dock");
    expect(after.verification).toBe("verified");
    expect(after.findings.find((f) => f.item === "mcp_entry")).toMatchObject({ owner: "gbrain-dock", state: "managed" });
    expect(after.findings.find((f) => f.item === "instructions_block")).toMatchObject({ owner: "gbrain", state: "official" });

    const again = await codexModule.plan(s.hctx, s.target, "install");
    expect(stepOps(again)).toEqual(["skip", "skip"]);

    const rm = await applyPlan(s.hctx, await codexModule.plan(s.hctx, s.target, "remove"), s.runOfficial);
    expect(outcomes(rm).sort()).toEqual(["ran", "removed"]);
    expect(readFileSync(s.config, "utf8")).toBe(BASE_CONFIG);
    expect(readFileSync(s.hooks, "utf8")).toBe(ORCA_HOOKS);
    expect(s.calls.at(-1)).toContain("--remove");
    expect(readReceipt(s.hctx.stateDir, "codex", s.root)).toBeNull();
  });

  test("a rotated token updates the managed block in place", async () => {
    const s = setup();
    await applyPlan(s.hctx, await codexModule.plan(s.hctx, s.target, "install"), s.runOfficial);
    const rotated: HarnessCtx = { ...s.hctx, mcp: { url: URL, token: "tok-rotated-999999" } };
    const plan = await codexModule.plan(rotated, s.target, "install");
    expect(stepOps(plan)).toEqual(["block_upsert", "skip"]);
    const r = await applyPlan(rotated, plan, s.runOfficial);
    expect(outcomes(r)[0]).toBe("updated");
    const text = readFileSync(s.config, "utf8");
    expect(countServerHeaders(text)).toBe(1);
    expect(text).toContain("tok-rotated-999999");
  });

  test("no config.toml yet: install creates it and remove deletes it again", async () => {
    const s = setup({ config: null });
    const r = await applyPlan(s.hctx, await codexModule.plan(s.hctx, s.target, "install"), s.runOfficial);
    expect(outcomes(r)).toEqual(["written", "ran"]);
    expectValidSingleTable(readFileSync(s.config, "utf8"));
    await applyPlan(s.hctx, await codexModule.plan(s.hctx, s.target, "remove"), s.runOfficial);
    expect(existsSync(s.config)).toBe(false);
  });

  test("foreign table: status reports it, install and remove leave it byte-identical", async () => {
    const original =
      BASE_CONFIG +
      [
        "[mcp_servers.gbrain]",
        'url = "http://127.0.0.1:3131/mcp"',
        'bearer_token_env_var = "GBRAIN_REMOTE_TOKEN"',
        "",
        "[mcp_servers.gbrain.tools.search]",
        'approval_mode = "approve"',
        "",
        "[tui]",
        'theme = "dark"',
        "",
      ].join("\n");
    const s = setup({ config: original });
    const st = await codexModule.status(s.hctx, s.target);
    expect(st.connection).toBe("user");
    expect(st.findings.find((f) => f.item === "mcp_entry")).toMatchObject({ owner: "user", state: "foreign" });

    const install = await codexModule.plan(s.hctx, s.target, "install");
    expect(install.steps[0]).toMatchObject({ op: "skip" });
    await applyPlan(s.hctx, install, s.runOfficial);
    expect(readFileSync(s.config, "utf8")).toBe(original);
    expect((await codexModule.status(s.hctx, s.target)).findings.find((f) => f.item === "mcp_entry")).toMatchObject({ owner: "user", state: "foreign" });

    await applyPlan(s.hctx, await codexModule.plan(s.hctx, s.target, "remove"), s.runOfficial);
    expect(readFileSync(s.config, "utf8")).toBe(original);
    expect(readFileSync(s.hooks, "utf8")).toBe(ORCA_HOOKS);
  });

  test("a foreign entry written as dotted keys is reported and left alone", async () => {
    const original = 'mcp_servers.gbrain.url = "http://x/mcp"\n' + BASE_CONFIG;
    const s = setup({ config: original });
    expect((await codexModule.status(s.hctx, s.target)).findings.find((f) => f.item === "mcp_entry")).toMatchObject({ state: "foreign" });
    const plan = await codexModule.plan(s.hctx, s.target, "install");
    expect(plan.steps[0]).toMatchObject({ op: "skip" });
    await applyPlan(s.hctx, plan, s.runOfficial);
    expect(readFileSync(s.config, "utf8")).toBe(original);
  });

  test("invalid TOML is never touched", async () => {
    const broken = BASE_CONFIG + "[mcp_servers.gbrain\nurl = \n";
    const s = setup({ config: broken });
    const st = await codexModule.status(s.hctx, s.target);
    expect(st.findings.find((f) => f.item === "mcp_entry")).toMatchObject({ state: "other" });
    const plan = await codexModule.plan(s.hctx, s.target, "install");
    expect(plan.steps[0]).toMatchObject({ op: "skip" });
    await applyPlan(s.hctx, plan, s.runOfficial);
    expect(readFileSync(s.config, "utf8")).toBe(broken);
  });

  test("no MCP token: MCP step is skipped with a reason", async () => {
    const s = setup({ token: null });
    const plan = await codexModule.plan(s.hctx, s.target, "install");
    expect(plan.steps[0].op).toBe("skip");
    expect((plan.steps[0] as { reason: string }).reason).toContain("token");
    const st = await codexModule.status(s.hctx, s.target);
    expect(st.notes.join(" ")).toContain("no MCP token");
  });

  test("gbrain's own entry and hooks are reported as official and left alone", async () => {
    const original = BASE_CONFIG + '# gbrain setup (gbrain): owned by fingerprint\n[mcp_servers.gbrain]\ncommand = "/c/gbrain.exe"\nargs = ["serve"]\n';
    const hooks = JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "/c/x/.gbrain/hook-launcher/gbrain-hook gbrain hook turn" }] }, { hooks: [{ type: "command", command: "C:/u/.orca/agent-hooks/codex-hook.cmd" }] }] } }, null, 2);
    const s = setup({ config: original, hooks });
    writeFileSync(s.agents, "# mine\n\n" + BRAIN_FIRST);
    const st = await codexModule.status(s.hctx, s.target);
    expect(st.connection).toBe("official");
    expect(st.findings.filter((f) => f.state === "official").map((f) => f.item).sort()).toEqual(["hooks", "instructions_block", "mcp_entry"]);
    expect(st.findings.find((f) => f.owner === "orca")).toBeDefined();
    const plan = await codexModule.plan(s.hctx, s.target, "install");
    expect(stepOps(plan)).toEqual(["skip", "skip"]);
  });

  test("without gbrain installed the brain-first block is gbrain-dock's own, in a non-empty AGENTS.override.md", async () => {
    const s = setup({ gbrain: false });
    const override = join(s.root, "AGENTS.override.md");
    writeFileSync(override, "# override\n");
    writeFileSync(s.agents, "# base\n");
    const plan = await codexModule.plan(s.hctx, s.target, "install");
    expect(plan.steps[1]).toMatchObject({ op: "block_upsert", path: override });
    await applyPlan(s.hctx, plan);
    expect(readFileSync(override, "utf8")).toContain("<!-- gbrain-dock:brain-first:begin -->");
    expect(readFileSync(s.agents, "utf8")).toBe("# base\n");
    await applyPlan(s.hctx, await codexModule.plan(s.hctx, s.target, "remove"));
    expect(readFileSync(override, "utf8")).toBe("# override\n");
  });
  test("detect: ~/.codex-* profiles with Codex files, CODEX_HOME as its own target", () => {
    const home = mkdtempSync(join(tmpdir(), "gbrain-dock-codex-"));
    const ctx = makeCtx({ home });
    const hctx: HarnessCtx = { ...ctx, mcp: { url: URL, token: TOKEN }, gbrain: mockGbrain(true) };
    mkdirSync(join(home, ".codex"));
    mkdirSync(join(home, ".codex-work"));
    writeFileSync(join(home, ".codex-work", "config.toml"), "");
    mkdirSync(join(home, ".codex-empty")); // no Codex file: not a profile
    const targets = codexModule.detect(hctx);
    expect(targets.map((t) => t.id)).toEqual(["default", ".codex-work"]);
    expect(targets[1].root).toBe(join(home, ".codex-work"));

    const custom = join(home, "elsewhere", "codex");
    mkdirSync(custom, { recursive: true });
    const live = { ...hctx, isolated: false, env: { ...hctx.env, CODEX_HOME: custom } };
    expect(codexModule.detect(live).map((t) => t.id)).toEqual(["default", ".codex-work", "CODEX_HOME"]);
    const sameAsDefault = { ...live, env: { ...live.env, CODEX_HOME: join(home, ".codex") } };
    const [def] = codexModule.detect(sameAsDefault);
    expect(def.label).toBe("Codex (CODEX_HOME)");
  });

  test("a second profile gets its own config and receipt, and gbrain's setup is aimed at it with CODEX_HOME", async () => {
    const s = setup();
    const work = join(s.home, ".codex-work");
    mkdirSync(work);
    writeFileSync(join(work, "config.toml"), BASE_CONFIG);
    const target = codexModule.detect(s.hctx).find((t) => t.id === ".codex-work")!;
    const plan = await codexModule.plan(s.hctx, target, "install");
    const run = plan.steps.find((x) => x.op === "run");
    expect(run && run.op === "run" ? run.env : null).toEqual({ CODEX_HOME: work });
    await applyPlan(s.hctx, plan, s.runOfficial);
    expectValidSingleTable(readFileSync(join(work, "config.toml"), "utf8"));
    expect(existsSync(s.config) && readFileSync(s.config, "utf8").includes("mcp_servers")).toBe(false);
    const rm = await codexModule.plan(s.hctx, target, "remove");
    expect(rm.steps.find((x) => x.op === "run" && x.env?.CODEX_HOME === work)).toBeDefined();
  });
});
