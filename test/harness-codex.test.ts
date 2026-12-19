import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import type { GbrainRunner } from "../src/core/gbrain.ts";
import { applyPlan, type OfficialRunner } from "../src/harness/executor.ts";
import { codexModule } from "../src/harness/codex.ts";
import type { HarnessCtx } from "../src/harness/types.ts";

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



describe("codex harness", () => {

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

});
