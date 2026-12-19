import { buildEngineStatus } from "../src/commands/status.ts";
import { mapEngineStatus } from "../src/ui/engine-mappers.ts";
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ENGINE_TOKEN_HEADER, DockError, type DocsTargetStatus, type MaintenanceRun, type MaintenanceStatus } from "../src/core/contract.ts";
import { loadConfig } from "../src/core/config.ts";
import type { Ctx } from "../src/core/context.ts";
import { getSecret, hasSecret, setSecret } from "../src/core/secrets.ts";
import type { DoctorReport } from "../src/commands/doctor.ts";
import type { SetupStep } from "../src/commands/setup.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { makeEngineClient } from "../src/serve/client.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import type { RunRequest } from "../src/maintenance/runner.ts";
import { markFailed, markImported } from "../src/maintenance/ingest.ts";
import { createEngineAdapter, countAppliedSteps, mapDoctorChecks, mapFolderEntries, mapHarnessStatus, mapSchedule, mapSetupSteps, mapWorklogs, ollamaComponent, parseLogLine, pickPlan } from "../src/ui/engine-adapter.ts";
import { serveUiMount } from "../src/ui/server.ts";
import type { PlanView } from "../src/ui/types.ts";
import { fakeFetch, tempCtx } from "./engine-helpers.ts";
import { seedStoredSessions } from "./session-fixtures.ts";

// Storing a secret starts a real PowerShell process: 4-5 s per test on a quiet PC, over the 5 s default on a busy one.
setDefaultTimeout(30_000);

const TOKEN = "ui-test-token-0123456789";

/** Fake maintenance runner: records start requests; status reads config.json like the real runner. */
function fakeMaintenance(ctx: Ctx) {
  const requests: RunRequest[] = [];
  const state: { running: MaintenanceRun | null; last: MaintenanceRun | null; busy: boolean } = { running: null, last: null, busy: false };
  return {
    requests,
    state,
    status(): MaintenanceStatus {
      const config = loadConfig(ctx.stateDir);
      return {
        schedule: { ...config.schedule, nextRunAt: null },
        summarize: { enabled: config.summarize.enabled, provider: config.ai.provider ?? "none", model: config.ai.model, retentionDays: config.summarize.retentionDays },
        running: state.running,
        last: state.last,
      };
    },
    cancel: () => false,
    retrySummaryFailures() {
      const run: MaintenanceRun = { trigger: "manual", startedAt: "2026-12-04T00:00:00.000Z", finishedAt: null, steps: [], issues: [] };
      return { run, done: Promise.resolve(run) };
    },
    start(request: RunRequest) {
      if (state.busy) throw new DockError("already_running", "a maintenance run is still running");
      requests.push(request);
      const run: MaintenanceRun = { trigger: request.trigger, startedAt: "2026-12-04T00:00:00.000Z", finishedAt: null, steps: [], issues: [] };
      state.running = run;
      return { run, done: Promise.resolve(run) };
    },
  };
}

/** Engine handler with the UI mounted, as `gbrain-dock serve` composes it; no socket is opened. */
function makeServe(ctx: Ctx, opts: { maintenance?: ReturnType<typeof fakeMaintenance>; intercept?: (url: string) => Response | null; opened?: string[] } = {}) {
  const handler = createEngineHandler({
    ctx,
    token: TOKEN,
    queue: new MaintenanceQueue(null),
    server: { snapshot: () => ({ state: "running", pid: 4242, port: ctx.config.port, version: "0.0.0-test", lastError: null }) },
    fetch: fakeFetch({}),
    loadUpdate: async () => null,
    maintenance: opts.maintenance,
    openFolder: (folder) => opts.opened?.push(folder),
    ui: serveUiMount(ctx, TOKEN),
  });
  const host = `127.0.0.1:${ctx.config.uiPort}`;
  const ui = (method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) => {
    const headers: Record<string, string> = { host };
    const token = opts.token === undefined ? TOKEN : opts.token;
    if (token) headers[ENGINE_TOKEN_HEADER] = token;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return handler(new Request(`http://${host}${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }));
  };
  const adapter = createEngineAdapter({
    ctx,
    client: makeEngineClient(`http://${host}/api/v1`, TOKEN, async (url, init) => opts.intercept?.(url) ?? handler(new Request(url, init))),
  });
  return { handler, ui, adapter };
}

function withClaudeProfile(ctx: Ctx): Ctx {
  mkdirSync(join(ctx.home, ".claude"), { recursive: true });
  writeFileSync(join(ctx.home, ".claude", "settings.json"), JSON.stringify({ hooks: {} }, null, 2));
  writeFileSync(join(ctx.home, ".claude.json"), JSON.stringify({ numStartups: 1 }, null, 2));
  return ctx;
}

describe("engine result mapping", () => {
  test("doctor checks keep ids and turn fix into fixHint", () => {
    const report: DoctorReport = {
      ok: false,
      passed: 1,
      failed: 1,
      checks: [
        { id: "bun", label: "bun runtime", ok: true, detail: "C:/bun.exe (1.4.5)", fix: null },
        { id: "api-key", label: "API key", ok: false, detail: "not stored", fix: "gbrain-dock setup --api-key-stdin --apply" },
      ],
    };
    const checks = mapDoctorChecks(report);
    expect(checks).toEqual([
      { id: "bun", label: "bun runtime", ok: true, detail: "C:/bun.exe (1.4.5)" },
      { id: "api-key", label: "API key", ok: false, detail: "not stored", fixHint: "gbrain-dock setup --api-key-stdin --apply" },
    ]);
  });

  test("harness status flattens targets and keeps foreign findings visible", () => {
    const target = (id: string) => ({ harness: "omp" as const, id, label: id, root: `C:/h/${id}` });
    const items = mapHarnessStatus({
      mcpTokenStored: true,
      harnesses: [
        {
          id: "omp",
          label: "omp",
          detected: true,
          targets: [
            { target: target("default"), connection: "gbrain-dock", findings: [{ item: "mcp_entry", path: "a", owner: "gbrain-dock", state: "managed" }], verification: "verified", notes: [] },
            { target: target("ompb"), connection: "user", findings: [{ item: "recall_extension", path: "b", owner: "user", state: "foreign" }], verification: "verified", notes: ["own"] },
          ],
        },
        { id: "codex", label: "Codex", detected: false, targets: [] },
      ],
    });
    expect(items.map((i) => [i.target.id, i.connection, i.findings.map((f) => f.state)])).toEqual([
      ["default", "gbrain-dock", ["managed"]],
      ["ompb", "user", ["foreign"]],
    ]);
  });

  test("setup steps map to install progress, plan and apply", () => {
    const steps: SetupStep[] = [
      { id: "config", label: "config.json", kind: "none", detail: "up to date" },
      { id: "init", label: "brain", kind: "run", detail: "gbrain init", command: "gbrain init --pglite" },
      { id: "ollama", label: "Ollama", kind: "manual", detail: "install Ollama", command: "winget install Ollama" },
    ];
    expect(mapSetupSteps(steps, false).map((s) => s.status)).toEqual(["done", "pending", "pending"]);
    const applied = mapSetupSteps(
      [
        { ...steps[0], outcome: "skipped" },
        { ...steps[1], outcome: "failed", error: "exit 1" },
        { ...steps[2], outcome: "manual" },
      ],
      true,
    );
    expect(applied.map((s) => [s.status, s.detail])).toEqual([
      ["done", "up to date"],
      ["error", "exit 1"],
      ["pending", "winget install Ollama"],
    ]);
  });

  test("plan selection, applied step count and log lines", () => {
    const plan = (h: string, id: string) => ({ harness: h, target: { id, label: id, root: id }, operation: "install", warnings: [], steps: [] }) as unknown as PlanView;
    expect(pickPlan([plan("omp", "a"), plan("omp", "b")], "omp", "b").target.id).toBe("b");
    expect(() => pickPlan([], "omp", "x")).toThrow("no plan");
    const counted = countAppliedSteps([
      { harness: "omp", target: "a", backupDir: null, receipt: null, results: [
        { op: "json_set", item: "mcp", outcome: "written" },
        { op: "skip", item: "x", outcome: "skipped" },
        { op: "file_write", item: "ext", outcome: "unchanged" },
        { op: "run", item: "official", outcome: "failed", detail: "boom" },
      ] },
    ]);
    expect(counted).toEqual({ applied: 1, failed: ["official: boom"] });
    expect(parseLogLine("2026-12-04T00:00:00.000Z [gbrain] server failed: Bearer abcdefghijklmnop")).toEqual({
      ts: "2026-12-04T00:00:00.000Z",
      level: "error",
      source: "gbrain",
      message: "server failed: Bearer <secret>",
    });
  });
});

describe("engine adapter over the engine API", () => {
  test("harness status and plan come from the real harness modules, secret-free", async () => {
    const ctx = withClaudeProfile(tempCtx());
    const { adapter } = makeServe(ctx);
    const items = await adapter.listHarnesses();
    const claude = items.find((i) => i.target.harness === "claude-code" && i.target.id === "default");
    expect(claude).toBeDefined();
    expect(claude!.connection).toBe("not_connected");

    const plan = await adapter.planHarness({ harness: "claude-code", targetId: "default", operation: "install" });
    expect(plan.harness).toBe("claude-code");
    expect(plan.target.id).toBe("default");
    expect(plan.steps.length).toBeGreaterThan(0);
    for (const step of plan.steps) {
      expect(step).not.toHaveProperty("content");
      expect(step).not.toHaveProperty("body");
    }
    await expect(adapter.applyHarness({ harness: "claude-code", targetId: "default", operation: "install", confirmed: false })).rejects.toThrow("plan preview");
  });

  test("doctor and onboarding reflect engine checks", async () => {
    const ctx = tempCtx();
    const { adapter } = makeServe(ctx);
    const onboarding = await adapter.runDoctor();
    const ids = onboarding.checks.map((check) => check.id);
    expect(ids).toContain("api-key");
    expect(ids).toContain("ollama");
    const apiKey = onboarding.checks.find((check) => check.id === "api-key")!;
    expect(apiKey.ok).toBe(false);
    expect(apiKey.fixHint).toContain("gbrain-dock setup");
    expect(onboarding.hasApiKey).toBe(false);
    expect(onboarding.completed).toBe(false);
    expect(onboarding.installSteps.some((step) => step.id === "config" && step.status === "pending")).toBe(true);
  });

  test("status, config-backed views and unavailable features", async () => {
    const ctx = tempCtx();
    const { adapter } = makeServe(ctx);
    const status = await adapter.getStatus();
    expect(status.serverState).toBe("running");
    expect(status.pid).toBe(4242);
    expect(status.components.map((c) => c.id)).toEqual(["gbrain", "ollama", "embedding", "llm"]);

    const folder = join(ctx.home, "docs");
    expect((await adapter.addFolder(folder)).map((f) => [f.path, f.docCount])).toEqual([[folder, null]]);
    expect(await adapter.removeFolder(folder)).toEqual([]);
    await expect(adapter.ingestFolder()).rejects.toMatchObject({ code: "not_available" });
    expect((await adapter.updateCapture({ sessions: false })).sessions).toBe(false);
    await expect(adapter.updateUpdateSettings({ channel: "beta" })).rejects.toMatchObject({ code: "not_available" });
    await expect(adapter.checkUpdates()).rejects.toMatchObject({ code: "not_available" });

    const settings = await adapter.getSettings();
    expect(settings.autoStart).toBe(false);
    await expect(adapter.saveSettings({ autoStart: true })).rejects.toThrow("isolated");
    expect((await adapter.saveSettings({ updateSource: "https://feed.example/latest.json" })).updateSource).toBe("https://feed.example/latest.json");
  });
});

describe("maintenance mapping", () => {
  const config = (over: Record<string, unknown> = {}) => ({ ...loadConfig(tempCtx().stateDir), ...over }) as ReturnType<typeof loadConfig>;
  const run = (over: Partial<MaintenanceRun>): MaintenanceRun => ({ trigger: "manual", startedAt: "2026-12-04T00:00:00.000Z", finishedAt: "2026-12-04T00:05:00.000Z", steps: [], issues: [], ...over });
  const status = (over: Partial<MaintenanceStatus>): MaintenanceStatus => ({
    schedule: { enabled: false, days: [], times: [], nextRunAt: null },
    summarize: { enabled: true, provider: "openai", model: "m", retentionDays: 14 },
    running: null,
    last: null,
    ...over,
  });

  test("folder rows sum a pattern's folders and keep each folder's state", () => {
    const target = (folder: string, over: Partial<DocsTargetStatus> = {}): DocsTargetStatus => ({ folder, status: "idle", docCount: null, lastIndexedAt: null, error: null, changed: false, ...over });
    const rows = mapFolderEntries([
      { path: "D:/docs", source: "common", extensions: [".md"], wildcard: false, isDefault: true, targets: [target("D:/docs", { docCount: 3, lastIndexedAt: "2026-12-04T00:05:00.000Z" })] },
      {
        path: "D:/wt/*/docs",
        source: "repo",
        extensions: [".md"],
        wildcard: true,
        isDefault: false,
        targets: [
          target("D:/wt/a/docs", { docCount: 2, lastIndexedAt: "2026-12-04T00:01:00.000Z" }),
          target("D:/wt/b/docs", { docCount: 5, lastIndexedAt: "2026-12-04T00:09:00.000Z", status: "error", error: "import: 종료 코드 1" }),
        ],
      },
      { path: "D:/none/*", source: "common", extensions: [".md"], wildcard: true, isDefault: false, targets: [] },
      { path: "D:/busy", source: "common", extensions: [".md"], wildcard: false, isDefault: false, targets: [target("D:/busy", { status: "indexing" })] },
    ]);
    expect(rows.map((row) => [row.status, row.docCount, row.lastIndexedAt])).toEqual([
      ["idle", 3, "2026-12-04T00:05:00.000Z"],
      ["error", 7, "2026-12-04T00:09:00.000Z"],
      ["missing", null, null],
      ["indexing", null, null],
    ]);
    expect(rows[0].isDefault).toBe(true);
    expect(rows[1].folders.map((folder) => folder.path)).toEqual(["D:/wt/a/docs", "D:/wt/b/docs"]);
    expect(rows[1].error).toBe("D:/wt/b/docs: import: 종료 코드 1");
    expect(rows[2].error).toContain("No folder matches");
  });

  test("schedule maps to manual, hourly and daily", () => {
    const hourly = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);
    expect(mapSchedule({ enabled: false, days: ["mon"], times: ["17:20", "12:00"] }, true)).toEqual({ schedule: "manual", scheduleTime: "12:00" });
    expect(mapSchedule({ enabled: true, days: ["mon"], times: ["17:20", "12:00"] }, false).schedule).toBe("manual");
    expect(mapSchedule({ enabled: true, days: ["mon"], times: ["17:20", "12:00"] }, true)).toEqual({ schedule: "daily", scheduleTime: "12:00" });
    expect(mapSchedule({ enabled: true, days: ["mon"], times: hourly }, true).schedule).toBe("hourly");
  });

  test("worklogs are newest first, one session each", () => {
    expect(mapWorklogs([
      { date: "2026-12-01", id: "a1", title: "old", cwd: null, model: null },
      { date: "2026-12-03", id: "b2", title: "new", cwd: "D:\\repo", model: "opus" },
    ])).toEqual([
      { id: "b2", date: "2026-12-03", title: "new", sessionCount: 1, tools: ["opus"], summary: "Working folder: D:\\repo" },
      { id: "a1", date: "2026-12-01", title: "old", sessionCount: 1, tools: [], summary: "" },
    ]);
  });

  test("managed Ollama state is shown; unmanaged falls back to reachability", () => {
    expect(ollamaComponent({ reachable: false, model: false, managed: true, state: "failed" }).health).toBe("error");
    expect(ollamaComponent({ reachable: true, model: true, managed: true, state: "external" }).detail).toContain("did not start");
    expect(ollamaComponent({ reachable: true, model: true })).toEqual({ health: "running", detail: "answering" });
  });
});

describe("engine adapter with maintenance routes", () => {
  test("ingest starts the import for the folder's source and returns indexing rows", async () => {
    const ctx = tempCtx();
    const maintenance = fakeMaintenance(ctx);
    const { adapter } = makeServe(ctx, { maintenance });
    expect((await adapter.getFeatures()).ingest).toBe(true);
    const folder = join(ctx.home, "docs");
    await adapter.addFolder(folder);

    const rows = await adapter.ingestFolder(folder);
    expect(rows.map((f) => [f.path, f.status, f.source, f.extensions])).toEqual([[folder, "indexing", "common", [".md"]]]);
    expect(maintenance.requests).toEqual([{ trigger: "manual", steps: ["import", "embed"], source: undefined, folder }]);

    maintenance.state.running = null;
    await adapter.ingestFolder();
    expect(maintenance.requests[1].source).toBeUndefined();
    await expect(adapter.ingestFolder(join(ctx.home, "other"))).rejects.toThrow("not registered");

    maintenance.state.busy = true;
    await expect(adapter.ingestFolder()).rejects.toMatchObject({ code: "already_running" });
  });

  test("folders holding GBrain's or a tool's own data: a manual add asks first, the finder never adds them", async () => {
    const ctx = tempCtx();
    const { adapter } = makeServe(ctx, { maintenance: fakeMaintenance(ctx) });
    const root = ctx.home.replace(/\\/g, "/");
    const ownData = [`${root}/.gbrain/content`, `${root}/.claude/projects`, `${root}/.gbrain-dock/logs`];
    for (const path of ownData) await expect(adapter.addFolder(path)).rejects.toMatchObject({ code: "confirm_internal" });
    expect((await adapter.addFolder(ownData[0], { hasConfirmedInternalFolder: true })).map((folder) => folder.path)).toEqual([ownData[0]]);
    // The default documents folder (<home>/gbrain) is not <home>/.gbrain
    const addResult = await adapter.addFolders([{ path: ownData[1] }, { path: `${root}/gbrain` }]);
    expect(addResult.added).toEqual([`${root}/gbrain`]);
    expect(addResult.skipped.map((entry) => entry.path)).toEqual([ownData[1]]);
  });

  test("folder rows show expanded folders, recorded counts and errors; open only takes registered folders", async () => {
    const ctx = tempCtx();
    const opened: string[] = [];
    const { adapter } = makeServe(ctx, { maintenance: fakeMaintenance(ctx), opened });
    const root = ctx.home.replace(/\\/g, "/");
    for (const name of ["a", "b"]) mkdirSync(join(ctx.home, "wt", name, "docs"), { recursive: true });
    const pattern = `${root}/wt/*/docs`;
    await expect(adapter.addFolder(`${root}/wt/*x/docs`)).rejects.toThrow("whole path level");
    await expect(adapter.addFolder("relative/docs")).rejects.toThrow("absolute path");
    const rows = await adapter.addFolder(pattern);
    expect(rows[0]).toMatchObject({ path: pattern, wildcard: true, status: "idle", docCount: null, lastIndexedAt: null });
    expect(rows[0].folders.map((folder) => folder.path)).toEqual([`${root}/wt/a/docs`, `${root}/wt/b/docs`]);

    const a = { source: "common", folder: `${root}/wt/a/docs`, entry: pattern, extensions: [".md"], exclude: [] };
    markImported(ctx, a, "f", 4);
    markFailed(ctx, { ...a, folder: `${root}/wt/b/docs` }, "import: 종료 코드 1 (로그 확인)");
    const after = (await adapter.listFolders())[0];
    expect(after.folders.map((folder) => [folder.status, folder.docCount])).toEqual([["idle", 4], ["error", null]]);
    expect(after).toMatchObject({ status: "error", docCount: 4 });
    expect(after.lastIndexedAt).toBeString();

    expect(await adapter.openFolder(`${root}/wt/b/docs`)).toEqual({ opened: `${root}/wt/b/docs` });
    await expect(adapter.openFolder(`${root}/elsewhere`)).rejects.toThrow("not a registered docs folder");
    expect(opened).toEqual([`${root}/wt/b/docs`]);

    expect(await adapter.removeFolder(pattern)).toEqual([]);
  });

  test("summary schedule round-trips through config.schedule and config.summarize", async () => {
    const ctx = tempCtx();
    const { adapter } = makeServe(ctx, { maintenance: fakeMaintenance(ctx) });
    expect(await adapter.getCapture()).toMatchObject({ schedule: "manual", scheduleTime: "12:00" });

    expect(await adapter.updateCapture({ schedule: "daily", scheduleTime: "18:30" })).toMatchObject({ schedule: "daily", scheduleTime: "18:30" });
    let config = loadConfig(ctx.stateDir);
    expect(config.schedule).toEqual({ enabled: true, days: ["mon", "tue", "wed", "thu", "fri"], times: ["18:30"] });
    expect(config.summarize.enabled).toBe(true);

    expect((await adapter.updateCapture({ schedule: "hourly" })).schedule).toBe("hourly");
    expect(loadConfig(ctx.stateDir).schedule.times).toHaveLength(24);
    expect(await adapter.updateCapture({ schedule: "daily" })).toMatchObject({ schedule: "daily", scheduleTime: "18:00" });

    expect((await adapter.updateCapture({ schedule: "manual", sessions: false })).schedule).toBe("manual");
    config = loadConfig(ctx.stateDir);
    expect(config.schedule.enabled).toBe(false);
    expect(config.capture.sessions).toBe(false);
    await expect(adapter.updateCapture({ scheduleTime: "25:00" })).rejects.toThrow("HH:MM");
    await expect(adapter.updateCapture({ schedule: "weekly" as never })).rejects.toThrow("schedule");
  });

  test("automatic search settings round-trip through config.recall: off keeps the mode, reset restores the defaults", async () => {
    const ctx = tempCtx();
    const { adapter } = makeServe(ctx, { maintenance: fakeMaintenance(ctx) });
    const standard = { mode: "always" as const, timeoutSeconds: 8, limit: 5, pauseSeconds: 60 };
    expect((await adapter.getCapture({ worklogs: false })).recall).toEqual(standard);

    const changed = { mode: "when_needed" as const, timeoutSeconds: 5, limit: 3, pauseSeconds: 0 };
    expect((await adapter.updateCapture({ recall: changed })).recall).toEqual(changed);
    expect(loadConfig(ctx.stateDir).recall).toMatchObject({ enabled: true, mode: "when_needed", timeoutMs: 5000, limit: 3, pauseSeconds: 0 });

    expect((await adapter.updateCapture({ recall: { mode: "off" } })).recall.mode).toBe("off");
    expect(loadConfig(ctx.stateDir).recall).toMatchObject({ enabled: false, mode: "when_needed" });

    expect((await adapter.updateCapture({ recall: { isReset: true } })).recall).toEqual(standard);
    await expect(adapter.updateCapture({ recall: { pauseSeconds: -1 } })).rejects.toThrow("at least 0");
  });

  test("worklog list and page come from the worklog routes", async () => {
    const ctx = tempCtx();
    const seen: string[] = [];
    const reply = (data: unknown) => new Response(JSON.stringify({ ok: true, command: "worklogs", code: "status", data }), { headers: { "content-type": "application/json" } });
    const intercept = (url: string) => {
      if (!url.includes("/worklogs")) return null;
      seen.push(url.slice(url.indexOf("/worklogs")));
      if (url.includes("/worklogs/page")) return reply({ date: "2026-12-03", id: "b2", markdown: "# new" });
      return reply([{ date: "2026-12-03", id: "b2", title: "new", cwd: null, model: "opus" }]);
    };
    const { adapter } = makeServe(ctx, { intercept });
    expect((await adapter.getCapture()).worklogs.map((w) => [w.id, w.tools])).toEqual([["b2", ["opus"]]]);
    expect(await adapter.getWorklog("2026-12-03", "b2")).toEqual({ date: "2026-12-03", id: "b2", markdown: "# new" });
    expect(seen).toEqual(["/worklogs", "/worklogs/page?date=2026-12-03&id=b2"]);
  });
});

describe("UI API on the serve port", () => {
  test("requests without the token header are rejected", async () => {
    const { ui } = makeServe(tempCtx());
    expect((await ui("GET", "/api/status", { token: null })).status).toBe(401);
    expect((await ui("GET", "/api/status", { token: "wrong" })).status).toBe(401);
    expect((await ui("POST", "/api/onboarding/apikey", { token: null, body: { apiKey: "sk-x-123456789" } })).status).toBe(401);
    expect((await ui("GET", "/api/v1/status", { token: null })).status).toBe(401);
    const ok = await ui("GET", "/api/features");
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.mode).toBe("engine");
  });

  test("the page carries the token and the header name; foreign Host is refused", async () => {
    const ctx = tempCtx();
    const { ui, handler } = makeServe(ctx);
    const page = await (await ui("GET", "/", { token: null })).text();
    expect(page).toContain(`content="${TOKEN}"`);
    expect(page).toContain(`content="${ENGINE_TOKEN_HEADER}"`);
    const evil = await handler(new Request(`http://evil.example/`, { headers: { host: "evil.example" } }));
    expect(evil.status).toBe(403);
  });

  test("API key save stores a secret and never echoes it", async () => {
    const ctx = tempCtx();
    const { ui } = makeServe(ctx);
    const KEY = "sk-ui-test-secret-key-0123456789";
    const response = await ui("POST", "/api/onboarding/apikey", { body: { apiKey: KEY } });
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text).data.hasApiKey).toBe(true);
    expect(hasSecret(ctx, "api-key")).toBe(true);
    expect(await getSecret(ctx, "api-key")).toBe(KEY);
    for (const path of ["/api/onboarding", "/api/settings", "/api/status"]) {
      expect(await (await ui("GET", path)).text()).not.toContain(KEY);
    }
    expect((await ui("POST", "/api/onboarding/apikey", { body: { apiKey: "  " } })).status).toBe(400);
  });

  test("worklog page and a busy maintenance run reach the page with their status codes", async () => {
    const ctx = tempCtx();
    const maintenance = fakeMaintenance(ctx);
    const { ui } = makeServe(ctx, { maintenance });
    expect((await ui("GET", "/api/worklogs/page?date=bad&id=x")).status).toBe(400);
    maintenance.state.busy = true;
    const busy = await ui("POST", "/api/folders/ingest", { body: {} });
    expect(busy.status).toBe(409);
    expect((await busy.json()).code).toBe("already_running");
  });

  // Each DPAPI call spawns PowerShell, which is slow on a loaded machine.
  test("API key views show only the masked key; reveal needs the token and answers no-store", async () => {
    const ctx = tempCtx();
    const { ui } = makeServe(ctx);
    expect((await (await ui("GET", "/api/settings")).json()).data.apiKeyMasked).toBeNull();
    expect((await ui("POST", "/api/apikey/reveal", { body: {} })).status).toBe(404);

    const KEY = "sk-ui-reveal-fake-key-abcdef0123";
    await setSecret(ctx, "api-key", KEY);
    const onboarding = (await (await ui("GET", "/api/onboarding")).json()).data;
    const settings = (await (await ui("GET", "/api/settings")).json()).data;
    expect(onboarding.apiKeyMasked).toBe("sk-ui-****0123");
    expect(settings.apiKeyMasked).toBe("sk-ui-****0123");
    expect(settings.hasApiKey).toBe(true);
    for (const path of ["/api/onboarding", "/api/settings", "/api/status"]) {
      expect(await (await ui("GET", path)).text()).not.toContain(KEY);
    }

    expect((await ui("POST", "/api/apikey/reveal", { token: null, body: {} })).status).toBe(401);
    expect((await ui("POST", "/api/apikey/reveal", { token: "wrong", body: {} })).status).toBe(401);
    const revealed = await ui("POST", "/api/apikey/reveal", { body: {} });
    expect(revealed.status).toBe(200);
    expect(revealed.headers.get("cache-control")).toBe("no-store");
    expect((await revealed.json()).data.apiKey).toBe(KEY);

    const changed = "sk-ui-changed-fake-key-9876543210";
    await ui("POST", "/api/onboarding/apikey", { body: { apiKey: changed } });
    expect((await (await ui("GET", "/api/settings")).json()).data.apiKeyMasked).toBe("sk-ui-****3210");
  }, 30_000);

  test("unavailable features answer 501 with code not_available", async () => {
    const { ui } = makeServe(tempCtx());
    const response = await ui("POST", "/api/folders/ingest", { body: {} });
    expect(response.status).toBe(501);
    expect((await response.json()).code).toBe("not_available");
  });
});

describe("language model that needs no API key", () => {
  test("setup completion follows the brain, not the language model", async () => {
    const ctx = tempCtx({ config: { ai: { provider: "ollama", baseUrl: "", model: "local-model" } } });
    const status = await buildEngineStatus(ctx, { state: "running", pid: 1, port: 3131, version: "1.0.0", lastError: null }, { running: null, queued: [], recent: [] }, { fetch: fakeFetch({}) });
    const view = mapEngineStatus(status, ctx.config, [], null, new Date());
    expect(view.onboardingCompleted).toBe(false);
    expect(view.components.find((component) => component.id === "llm")!.health).toBe("running");
  });
  test("a provider that needs a key is not set up without one", async () => {
    const ctx = tempCtx({ config: { ai: { provider: "openai", baseUrl: "", model: "some-model" } } });
    const status = await buildEngineStatus(ctx, { state: "running", pid: 1, port: 3131, version: "1.0.0", lastError: null }, { running: null, queued: [], recent: [] }, { fetch: fakeFetch({}) });
    const view = mapEngineStatus(status, ctx.config, [], null, new Date());
    expect(view.onboardingCompleted).toBe(false);
    expect(view.components.find((component) => component.id === "llm")!.health).toBe("degraded");
  });
});

describe("cleanup of sessions that are no conversation, through the UI API", () => {
  test("the plan reaches the screen and a removal without a stored token is refused in plain words", async () => {
    const { ui, adapter } = makeServe(seedStoredSessions());
    const plan = (await (await ui("GET", "/api/sessions/cleanup")).json()).data;
    expect(plan.candidates.map((candidate: { sessionId: string }) => candidate.sessionId)).toEqual(["greet-1", "run-1"]);
    expect(plan.restorablePages).toBe(0);
    expect((await adapter.getSessionCleanupPlan()).pages).toBe(3);
    const refused = await (await ui("POST", "/api/sessions/cleanup", { body: {} })).json();
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe("gbrain_unreachable");
  });
});
