import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { applyPlan, describePlan } from "../src/harness/executor.ts";
import { findForeignRulesSection, ompModule, piModule, renderExtension, rulesBody } from "../src/harness/omp.ts";
import type { HarnessCtx, Plan, Target } from "../src/harness/types.ts";

const TOKEN = "tok-abcdef123456";

function makeHome(opts: { token?: string | null; profiles?: string[]; pi?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), "gbrain-dock-omp-"));
  for (const p of opts.profiles ?? [".omp"]) mkdirSync(join(home, p, "agent", "extensions"), { recursive: true });
  if (opts.pi) mkdirSync(join(home, ".pi", "agent", "extensions"), { recursive: true });
  const ctx = makeCtx({ home, apply: true });
  const hctx: HarnessCtx = {
    ...ctx,
    mcp: { url: "http://127.0.0.1:3999/mcp", token: opts.token === undefined ? TOKEN : opts.token },
    gbrain: { locate: () => null, run: async () => ({ exitCode: 1, stdout: "", stderr: "", json: null }) },
  };
  return { home, hctx };
}

const ORCA = "// orca extension\nexport default function (pi) { pi.on('agent_start', () => {}); }\n";
const USER_EXT = [
  "import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';",
  "// my gbrain memory",
  "export default function (pi: ExtensionAPI) {",
  "  pi.on('before_agent_start', async (e, ctx) => { if (ctx.agent?.kind === 'sub') return; await callTool(c, 'query', {}); });",
  "  pi.on('session_stop', () => callTool(c, 'put_page', {}));",
  "  pi.on('tool_call', () => {});",
  "  pi.registerCommand('brain', { handler() {} });",
  "}",
  "",
].join("\n");
const USER_AGENTS = "# Global Rules\n\n## Language\n- answer in Korean\n\n## GBrain (shared brain)\n- search gbrain first\n  - details\n\n- remember decisions\n\n## Other\nkeep me\n";

async function run(hctx: HarnessCtx, plan: Plan) {
  return applyPlan(hctx, plan);
}

describe("detection", () => {
  test("several omp profiles and pi", () => {
    const { home, hctx } = makeHome({ profiles: [".omp", ".ompb", ".ompc"], pi: true });
    mkdirSync(join(home, ".ompx"), { recursive: true }); // no agent folder: not a target
    mkdirSync(join(home, ".other", "agent"), { recursive: true });
    const omp = ompModule.detect(hctx);
    expect(omp.map((t) => t.id)).toEqual([".omp", ".ompb", ".ompc"]);
    expect(omp[1].root).toBe(join(home, ".ompb", "agent"));
    expect(piModule.detect(hctx).map((t) => t.id)).toEqual([".pi"]);
  });

  test("PI_CODING_AGENT_DIR is ignored in isolated runs", () => {
    const { home, hctx } = makeHome();
    const extra = join(home, "custom", "agent");
    mkdirSync(extra, { recursive: true });
    const isolated = { ...hctx, env: { ...hctx.env, PI_CODING_AGENT_DIR: extra } };
    expect(ompModule.detect(isolated).map((t) => t.id)).toEqual([".omp"]);
    expect(ompModule.detect({ ...isolated, isolated: false }).map((t) => t.root)).toContain(extra);
  });
});

describe("omp install / remove", () => {
  test("install writes mcp, extension and block; orca files untouched; re-run is unchanged", async () => {
    const { home, hctx } = makeHome();
    const root = join(home, ".omp", "agent");
    const orca = join(root, "extensions", "orca-prefill.ts");
    writeFileSync(orca, ORCA);
    writeFileSync(join(root, "mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } } }, null, 2));
    writeFileSync(join(root, "AGENTS.md"), "# mine\n");
    const [target] = ompModule.detect(hctx);

    const plan = await ompModule.plan(hctx, target, "install");
    expect(plan.steps.map((s) => s.op)).toEqual(["json_set", "file_write", "block_upsert"]);
    expect(JSON.stringify(describePlan(plan))).not.toContain(TOKEN);
    const r = await run(hctx, plan);
    expect(r.results.map((x) => x.outcome)).toEqual(["written", "written", "written"]);

    const mcp = JSON.parse(readFileSync(join(root, "mcp.json"), "utf8"));
    expect(mcp.mcpServers.gbrain).toEqual({ type: "http", url: "http://127.0.0.1:3999/mcp", headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(mcp.mcpServers.other).toEqual({ command: "x" });
    const ext = readFileSync(join(root, "extensions", "gbrain-memory.ts"), "utf8");
    expect(ext).toContain('from "@oh-my-pi/pi-coding-agent"');
    expect(ext).toContain('pi.on("session_stop"');
    expect(ext).not.toContain("@@");
    const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# mine\n")).toBe(true);
    expect(agents).toContain("<!-- gbrain-dock:brain-first:begin -->");
    expect(readFileSync(orca, "utf8")).toBe(ORCA);

    const st = await ompModule.status(hctx, target);
    expect(st.connection).toBe("gbrain-dock");
    expect(st.verification).toBe("verified");
    const orcaFinding = st.findings.find((f) => f.path === orca)!;
    expect(orcaFinding).toMatchObject({ owner: "orca", state: "other" });

    // A connected profile plans nothing, so the onboarding check and the periodic check count it as connected.
    const rerun = await ompModule.plan(hctx, target, "install");
    expect(rerun.steps.map((step) => step.op)).toEqual(["skip", "skip", "skip"]);
    expect(rerun.steps.every((step) => step.op === "skip" && step.reason === "already in place")).toBe(true);
    const again = await run(hctx, rerun);
    expect(again.results.map((x) => x.outcome)).toEqual(["skipped", "skipped", "skipped"]);

    const rm = await run(hctx, await ompModule.plan(hctx, target, "remove"));
    expect(rm.results.every((x) => x.outcome === "removed")).toBe(true);
    expect(existsSync(join(root, "extensions", "gbrain-memory.ts"))).toBe(false);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe("# mine\n");
    expect(JSON.parse(readFileSync(join(root, "mcp.json"), "utf8")).mcpServers).toEqual({ other: { command: "x" } });
    expect(readFileSync(orca, "utf8")).toBe(ORCA);
  });

  test("config change updates an unchanged managed extension; a hand-edited one is reported modified and kept", async () => {
    const { home, hctx } = makeHome();
    const root = join(home, ".omp", "agent");
    const [target] = ompModule.detect(hctx);
    await run(hctx, await ompModule.plan(hctx, target, "install"));
    const extPath = join(root, "extensions", "gbrain-memory.ts");

    const changed: HarnessCtx = { ...hctx, config: { ...hctx.config, language: "ko", recall: { ...hctx.config.recall, limit: 9 } } };
    const st1 = await ompModule.status(changed, target);
    expect(st1.findings.find((f) => f.path === extPath)?.detail).toContain("update available");
    const r = await run(changed, await ompModule.plan(changed, target, "install"));
    expect(r.results.map((x) => x.outcome)).toEqual(["skipped", "updated", "updated"]);
    expect(readFileSync(extPath, "utf8")).toContain('"limit": 9');

    writeFileSync(extPath, readFileSync(extPath, "utf8") + "\n// my tweak\n");
    const st2 = await ompModule.status(changed, target);
    expect(st2.findings.find((f) => f.path === extPath)).toMatchObject({ owner: "gbrain-dock", state: "modified" });
    expect(st2.connection).toBe("modified");
    const plan = await ompModule.plan({ ...changed, config: { ...changed.config, language: "ko" } }, target, "install");
    expect(plan.steps.find((s) => s.item === "recall_extension")?.op).toBe("skip");
    await run(changed, plan);
    expect(readFileSync(extPath, "utf8")).toContain("// my tweak");
  });

  test("foreign extension, mcp entry and rules: status reports them, install and remove leave them byte-for-byte", async () => {
    const { home, hctx } = makeHome();
    const root = join(home, ".omp", "agent");
    const userExt = join(root, "extensions", "my-brain.ts");
    const orca = join(root, "extensions", "orca-agent-status.ts");
    writeFileSync(userExt, USER_EXT);
    writeFileSync(orca, ORCA);
    const mcpText = JSON.stringify({ mcpServers: { gbrain: { type: "http", url: "http://localhost:1/mcp", headers: { Authorization: "Bearer old" } } } }, null, "\t");
    writeFileSync(join(root, "mcp.json"), mcpText);
    writeFileSync(join(root, "AGENTS.md"), USER_AGENTS);
    const [target] = ompModule.detect(hctx);

    const st = await ompModule.status(hctx, target);
    expect(st.connection).toBe("user");
    expect(st.findings.find((f) => f.path === userExt)).toMatchObject({ owner: "user", state: "foreign" });
    expect(st.findings.find((f) => f.item === "mcp_entry")).toMatchObject({ owner: "user", state: "foreign" });
    expect(st.findings.find((f) => f.item === "instructions_block")).toMatchObject({ owner: "user", state: "foreign" });
    expect(st.findings.find((f) => f.path === orca)).toMatchObject({ owner: "orca", state: "other" });

    const install = await ompModule.plan(hctx, target, "install");
    expect(install.steps.every((s) => s.op === "skip")).toBe(true);
    expect(install.steps.map((s) => (s as any).reason).join(" ")).toContain("not written by gbrain-dock; left alone");
    await run(hctx, install);
    expect(existsSync(join(root, "extensions", "gbrain-memory.ts"))).toBe(false);
    expect(readFileSync(userExt, "utf8")).toBe(USER_EXT);

    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(USER_AGENTS);
    expect(readFileSync(join(root, "mcp.json"), "utf8")).toBe(mcpText);
    expect((await ompModule.status(hctx, target)).connection).toBe("user");

    const rm = await run(hctx, await ompModule.plan(hctx, target, "remove"));
    expect(rm.results).toEqual([]);
    expect(readFileSync(userExt, "utf8")).toBe(USER_EXT);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(USER_AGENTS);
    expect(readFileSync(join(root, "mcp.json"), "utf8")).toBe(mcpText);
    expect(readFileSync(orca, "utf8")).toBe(ORCA);
  });

  test("no MCP token: the mcp entry is a skip step", async () => {
    const { hctx } = makeHome({ token: null });
    const [target] = ompModule.detect(hctx);
    const plan = await ompModule.plan(hctx, target, "install");
    const mcp = plan.steps.find((s) => s.item === "mcp_entry")!;
    expect(mcp.op).toBe("skip");
    expect((mcp as any).reason).toContain("gbrain-dock setup --apply");
    expect((await ompModule.status(hctx, target)).notes.join(" ")).toContain("gbrain-dock setup --apply");
  });
});

describe("pi", () => {
  test("mcp.json entry with exposure; extension; remove cleans up", async () => {
    const { home, hctx } = makeHome({ profiles: [], pi: true });
    const root = join(home, ".pi", "agent");
    const orca = join(root, "extensions", "orca-prefill.ts");
    writeFileSync(orca, ORCA);
    const [target] = piModule.detect(hctx);
    const plan = await piModule.plan(hctx, target, "install");
    expect(plan.steps.map((s) => s.op)).toEqual(["json_set", "file_write", "block_upsert"]);
    expect(JSON.stringify(describePlan(plan))).not.toContain(TOKEN);
    await run(hctx, plan);
    const entry = JSON.parse(readFileSync(join(root, "mcp.json"), "utf8")).mcpServers.gbrain;
    expect(entry.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(entry.exposure).toBe("deferred");
    expect(entry.toolExposure.think).toBe("direct");
    expect(entry.timeout).toBeGreaterThanOrEqual(120);
    expect(existsSync(join(root, "extensions", "gbrain-connection.json"))).toBe(false);
    const ext = readFileSync(join(root, "extensions", "gbrain-memory.ts"), "utf8");
    expect(ext).toContain('from "@earendil-works/pi-coding-agent"');
    expect(ext).toContain('pi.on("agent_settled"');
    expect(ext).not.toContain("session_stop");
    expect(ext).not.toContain("registerTool");
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toContain("mcp__gbrain__query");
    const st = await piModule.status(hctx, target);
    expect(st.connection).toBe("gbrain-dock");

    await run(hctx, await piModule.plan(hctx, target, "remove"));
    expect(existsSync(join(root, "extensions", "gbrain-memory.ts"))).toBe(false);
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
    expect(readFileSync(orca, "utf8")).toBe(ORCA);
  });

  test("an unmanaged connection file is left alone", async () => {
    const { home, hctx } = makeHome({ profiles: [], pi: true });
    const root = join(home, ".pi", "agent");
    const [target] = piModule.detect(hctx);
    await run(hctx, await piModule.plan(hctx, target, "install"));
    const sidecar = join(root, "extensions", "gbrain-connection.json");
    writeFileSync(sidecar, "{}\n");
    expect((await piModule.plan(hctx, target, "install")).steps.some((s) => s.op === "file_remove")).toBe(false);
  });

  test("no token: the mcp entry is skipped", async () => {
    const { hctx } = makeHome({ profiles: [], pi: true, token: null });
    const [target] = piModule.detect(hctx);
    const plan = await piModule.plan(hctx, target, "install");
    expect(plan.steps[0]).toMatchObject({ op: "skip", item: "mcp_entry" });
  });
});

describe("helpers", () => {
  test("rules section detection is generic", () => {
    expect(findForeignRulesSection("# A\n### gbrain notes\nx\n#### sub\ny\n### Next\nz")?.text).toBe("### gbrain notes\nx\n#### sub\ny");
    expect(findForeignRulesSection("# A\n## GBrain\nlast line\n\n")?.text).toBe("## GBrain\nlast line");
    expect(findForeignRulesSection("<!-- gbrain rules -->\nuse it\n<!-- /gbrain -->\nafter")?.text).toBe("<!-- gbrain rules -->\nuse it\n<!-- /gbrain -->");
    expect(findForeignRulesSection("# A\nmentions gbrain in prose\n")).toBeNull();
    const dockOnly = "<!-- gbrain-dock:brain-first:begin -->\n## GBrain\nx\n<!-- gbrain-dock:brain-first:end -->\n";
    expect(findForeignRulesSection(dockOnly)).toBeNull();
    const crlf = "# A\r\n## GBrain\r\nrule\r\n\r\n## B\r\nb\r\n";
    const m = crlf.match(new RegExp(findForeignRulesSection(crlf)!.pattern, "m"));
    expect(m?.[0]).toBe("## GBrain\r\nrule");
  });

  test("templates render with settings and language", () => {
    const cfg = makeCtx({ home: mkdtempSync(join(tmpdir(), "gbrain-dock-omp-")) }).config;
    const omp = renderExtension("omp", { ...cfg, capture: { sessions: false, maskSecrets: false, shouldSkipNonConversations: true } });
    expect(omp).toContain('"sessions": false');
    expect(omp).not.toContain("\r\n");
    expect(omp).not.toMatch(/8083|D:\\\\/);
    expect(cfg.capture.maskSecrets).toBe(false);
    expect(cfg.language).toBe("en");
    const env = { tools: ["omp", "omp-work", "pi", "Claude Code"], sessionTools: ["omp", "omp-work", "pi"], mcpUrl: "http://127.0.0.1:3999/mcp" };
    expect(rulesBody("omp", { ...cfg, language: "en" }, env)).toContain("Search first");
    const ko = rulesBody("omp", { ...cfg, language: "ko" }, env);
    expect(ko).toContain("## GBrain (omp·omp-work·pi·Claude Code 공용 지식창고)");
    expect(ko).toContain("MCP 서버 `gbrain`(http://127.0.0.1:3999/mcp)");
    expect(ko).toContain("`common` = 트러블슈팅·업무 문서, `default` = 기억(facts)과 지난 omp/omp-work/pi 대화 기록");
    expect(ko).toContain("긴 메모는 페이지(`put_page`·`capture`)로 남긴다");
    expect(ko).toContain("확장(gbrain-memory)이 메시지마다 상위 결과를 자동으로 붙이지만");
    expect(ko).not.toMatch(/\{\{|\[(omp|pi|recall|norecall)\]|8083|utility-server/);
    const piNoRecall = rulesBody("pi", { ...cfg, language: "ko", docsFolders: [{ path: "X:/docs", source: "common", extensions: [".md"] }, { path: "Y:/team", source: "team", extensions: [".md"] }], recall: { ...cfg.recall, enabled: false } }, env);
    expect(piNoRecall).toContain("`mcp__gbrain__query` 로 찾고");
    expect(piNoRecall).toContain("업무 문서(X:/docs)");
    expect(piNoRecall).not.toContain("Y:/team");
    expect(piNoRecall).toContain("`mcp__gbrain__capture`");
    expect(piNoRecall).not.toContain("MCP 서버 `gbrain`(");
  });
});

describe("pi profiles", () => {
  test("~/.pi and ~/.pi-NAME profiles are separate targets; look-alike folders are not", () => {
    const { home, hctx } = makeHome({ pi: true });
    mkdirSync(join(home, ".pi-work", "agent"), { recursive: true });
    mkdirSync(join(home, ".pip", "agent"), { recursive: true });
    mkdirSync(join(home, ".pi-empty"), { recursive: true }); // no agent folder
    const targets = piModule.detect(hctx);
    expect(targets.map((t) => t.id)).toEqual([".pi", ".pi-work"]);
    expect(targets[1].root).toBe(join(home, ".pi-work", "agent"));
    expect(ompModule.detect(hctx).map((t) => t.id)).toEqual([".omp"]);
  });

  test("PI_CODING_AGENT_DIR pointing into a ~/.pi-NAME profile marks that pi target and is not an omp target", () => {
    const { home, hctx } = makeHome({ pi: true });
    const work = join(home, ".pi-work", "agent");
    mkdirSync(work, { recursive: true });
    const live = { ...hctx, isolated: false, env: { ...hctx.env, PI_CODING_AGENT_DIR: work } };
    const pi = piModule.detect(live);
    expect(pi.map((t) => t.id)).toEqual([".pi", ".pi-work"]);
    expect(pi[1].meta?.fromEnv).toBe("PI_CODING_AGENT_DIR");
    expect(ompModule.detect(live).map((t) => t.root)).not.toContain(work);
  });

  test("install into a second pi profile writes only there and keeps its own receipt", async () => {
    const { home, hctx } = makeHome({ pi: true });
    mkdirSync(join(home, ".pi-work", "agent"), { recursive: true });
    const [first, second] = piModule.detect(hctx);
    await run(hctx, await piModule.plan(hctx, second, "install"));
    expect(existsSync(join(second.root, "mcp.json"))).toBe(true);
    expect(existsSync(join(first.root, "mcp.json"))).toBe(false);
    await run(hctx, await piModule.plan(hctx, second, "remove"));
    // The file gbrain-dock created and nothing else lives in is removed with its entry.
    expect(existsSync(join(second.root, "mcp.json"))).toBe(false);
  });
});
