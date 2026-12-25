import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { ENGINE_TOKEN_HEADER, DockError, type MaintenanceRun, type MaintenanceStatus } from "../src/core/contract.ts";
import { loadConfig } from "../src/core/config.ts";
import type { Ctx } from "../src/core/context.ts";
import { getSecret, hasSecret } from "../src/core/secrets.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { makeEngineClient } from "../src/serve/client.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import type { RunRequest } from "../src/maintenance/runner.ts";
import { createEngineAdapter } from "../src/ui/engine-adapter.ts";
import { serveUiMount } from "../src/ui/server.ts";
import { fakeFetch, tempCtx } from "./engine-helpers.ts";
import { homeWithGbrain } from "./gbrain-update-fixtures.ts";
import { saveExistingGbrainChoice } from "../src/onboarding/existing-gbrain-choice.ts";
import { buildProgress } from "../src/maintenance/progress.ts";
import { setLanguage } from "../src/core/i18n.ts";
import { explainFailure } from "../src/core/failure-reason.ts";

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
    ingestWhenFree(): void {},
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

  test("the page carries the header name but no token, which a one-time code buys; foreign Host is refused", async () => {
    const ctx = tempCtx();
    const { ui, handler } = makeServe(ctx);
    const page = await (await ui("GET", "/", { token: null })).text();
    expect(page).not.toContain(TOKEN);
    const { code } = (await (await ui("POST", "/api/session/code", { body: {} })).json()).data;
    const exchange = async () => (await ui("POST", "/api/session", { token: null, body: { code } })).status;
    expect([await exchange(), await exchange()]).toEqual([200, 401]);
    expect(page).toContain(`content="${ENGINE_TOKEN_HEADER}"`);
    const evil = await handler(new Request(`http://evil.example/`, { headers: { host: "evil.example" } }));
    expect(evil.status).toBe(403);
  });

  test("a gbrain used as is still shows gbrain-dock's own update notice", async () => {
    const ctx = homeWithGbrain({ isUserInstalled: true });
    saveExistingGbrainChoice(ctx, "use-as-is");
    const auto = { notInstalled: "C:/dock", notInstalledError: "access denied", availableVersion: "9.9.9" };
    const { adapter } = makeServe(ctx, { intercept: (url) => (url.includes("/update/progress") ? Response.json({ ok: true, data: { auto } }) : null) });
    const status = await adapter.getStatus();
    expect(status.keptAsIs).toBeDefined();
    expect(status.alert?.title).toContain("9.9.9");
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

  // Each DPAPI call spawns PowerShell, which is slow on a loaded machine.

});

describe("summary lines of an earlier run", () => {
  test("are worded in the language on screen, whatever language the run was in", () => {
    const failed = { title: "Deploy check", reason: "HTTP 429" };
    const run = { trigger: "manual", startedAt: "2026-12-04T00:00:00.000Z", finishedAt: "2026-12-04T00:01:00.000Z", steps: [], issues: ["업무 요약: Deploy check: HTTP 429", "업무 요약: disk is full"], summaryIssues: [], summarize: { phase: "done", total: 1, done: 1, failed: 1, failures: [failed] } } as unknown as MaintenanceRun;
    setLanguage("en");
    const shown = buildProgress({ running: null, last: run, summarize: { enabled: true, retentionDays: 0 } } as unknown as MaintenanceStatus).run!.issues;
    expect(shown).toEqual([`Work summary: Deploy check: ${explainFailure(failed.reason).text}`, "Work summary: disk is full"]);
  });
});
