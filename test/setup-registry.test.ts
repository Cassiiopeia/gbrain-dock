import { afterAll, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/cli.ts";
import { needsOnboarding } from "../src/commands/launch.ts";
import { ENGINE_ROUTES, ENGINE_TOKEN_HEADER } from "../src/core/contract.ts";
import { writeJsonAtomic } from "../src/core/fsutil.ts";
import { m, MESSAGES } from "../src/core/i18n.ts";
import { detectSetup, type SetupDetection } from "../src/onboarding/detect.ts";
import { buildSetupRegistry } from "../src/onboarding/modes.ts";
import { runStep, type SetupModeView, type SetupStep } from "../src/onboarding/registry.ts";
import { createEngineHandler } from "../src/serve/api.ts";
import { MaintenanceQueue } from "../src/serve/queue.ts";
import { fakeFetch, tempCtx } from "./engine-helpers.ts";

const homes: string[] = [];
const home = (apply = false) => {
  const ctx = tempCtx({ apply });
  homes.push(ctx.home);
  return ctx;
};
afterAll(() => homes.forEach((path) => rmSync(path, { recursive: true, force: true })));

test("three modes are registered, the last one only as a placeholder, and all their text exists", () => {
  const modes = buildSetupRegistry().view();
  expect(modes.map((mode) => [mode.id, mode.available, mode.steps.length > 0])).toEqual([["solo", true, true], ["join-team", true, true], ["host-team", false, false]]);
  const keys = modes.flatMap((mode) => [mode.copy.title, mode.copy.body, ...mode.steps.flatMap((step) => [step.copy.title, step.copy.body, ...step.ask.map((field) => field.copy)])]);
  expect(keys.filter((key) => !MESSAGES.en[key])).toEqual([]);
});

test("a new mode or step is one registration, and it runs detect, ask, apply, verify", async () => {
  const registry = buildSetupRegistry();
  const calls: string[] = [];
  let done = false;
  const step: SetupStep = {
    id: "extra",
    copy: { title: "setup.step.store.title", body: "setup.step.store.body" },
    asset: "setup/extra",
    ask: [{ name: "folder", kind: "text", copy: "setup.field.device" }],
    detect: async () => (calls.push("detect"), { ok: done, detail: "d" }),
    apply: async (_env, answers) => (calls.push(`apply ${answers.folder}`), (done = true), { ok: true, detail: "applied" }),
    verify: async () => (calls.push("verify"), { ok: done, detail: "v" }),
  };
  registry.addMode({ id: "new-mode", copy: step.copy, asset: "setup/new", available: true }, [step]);
  registry.addStep("solo", step);
  expect(registry.view().at(-1)!.steps.map((entry) => entry.id)).toEqual(["extra"]);
  expect(registry.view()[0]!.steps.at(-1)!.title).toBe(m("setup.step.store.title"));
  expect(() => registry.addStep("solo", step)).toThrow("twice");

  const env = { ctx: home(true) };
  expect(await runStep(registry, env, "new-mode", "extra")).toMatchObject({ status: "needs_input", missing: ["folder"] });
  expect(await runStep(registry, { ctx: home() }, "new-mode", "extra", { folder: "a" })).toMatchObject({ status: "plan" });
  calls.length = 0;
  expect(await runStep(registry, env, "new-mode", "extra", { folder: "a" })).toEqual({ status: "done", detail: "applied" });
  expect(calls).toEqual(["detect", "apply a", "verify"]);
  expect(await runStep(registry, env, "new-mode", "extra")).toMatchObject({ status: "already" });
});

test("a new home is not set up; a connected team store counts as set up", async () => {
  const ctx = home();
  const before = await detectSetup(ctx);
  expect(before).toMatchObject({ setUp: false, gbrain: { installed: false, version: null }, localStore: { initialized: false }, teamStores: [] });
  expect(before.tools.map((tool) => [tool.id, tool.installed, tool.connected])).toEqual([["claude-code", false, false], ["codex", false, false], ["omp", false, false], ["pi", false, false]]);
  expect(readdirSync(ctx.stateDir)).toEqual(["config.json"]);
  expect(needsOnboarding(ctx)).toBe(true);

  writeJsonAtomic(join(ctx.stateDir, "config.json"), { teamBrains: [{ id: "team", name: "Team", url: "http://team.test/mcp", enabled: true }] });
  mkdirSync(join(ctx.home, ".codex"));
  writeFileSync(join(ctx.home, ".codex", "config.toml"), 'model = "x"\n');
  const after = await detectSetup(ctx);
  expect(after.setUp).toBe(true);
  expect(after.teamStores).toEqual([{ id: "team", name: "Team", enabled: true, hasKey: false, managed: false }]);
  expect(after.tools.find((tool) => tool.id === "codex")).toMatchObject({ installed: true, connected: false });
  expect(needsOnboarding(ctx)).toBe(false);
});

test("the CLI and the engine routes answer detection and the modes without asking anything", async () => {
  const ctx = home();
  const cli = await run(["setup", "detect", "--home", ctx.home]);
  expect((cli.result.data as SetupDetection).setUp).toBe(false);
  expect((await run(["setup", "modes", "--home", ctx.home])).result.ok).toBe(true);

  const handler = createEngineHandler({ ctx, token: "t", queue: new MaintenanceQueue(null), server: { snapshot: () => ({ state: "stopped", pid: null, port: ctx.config.port, version: null, lastError: null }) }, fetch: fakeFetch({}) });
  const call = async (method: string, path: string, body?: unknown) =>
    (await handler(new Request(`http://engine.test/api/v1${path}`, { method, headers: { [ENGINE_TOKEN_HEADER]: "t" }, body: body ? JSON.stringify(body) : undefined }))).json() as Promise<any>;
  expect((await call("GET", "/setup/detect")).data.setUp).toBe(false);
  expect(((await call("GET", "/setup/modes")).data.modes as SetupModeView[]).length).toBe(3);
  expect(await call("POST", "/setup/step", { mode: "join-team", step: "invite" })).toMatchObject({ code: "needs_input", data: { missing: ["invite"] } });
  expect(await call("POST", "/setup/step", { mode: "join-team", step: "invite", answers: { invite: "nope" } })).toMatchObject({ ok: false, code: "bad_invite" });
  for (const path of ["/setup/detect", "/setup/modes", "/setup/step"]) expect(ENGINE_ROUTES.some((route) => route.path === `/api/v1${path}`)).toBe(true);
});
