// The full uninstall: only what gbrain-dock created is deleted, the plan says why the rest stays, the copy is made (and fits the disk) before anything goes, and a scan afterwards names what is left.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { uninstallCommand } from "../src/commands/uninstall.ts";
import { ENGINE_API_PREFIX, ENGINE_TOKEN_HEADER, type CommandResult } from "../src/core/contract.ts";
import type { Ctx } from "../src/core/context.ts";
import { defaultDocsFolderPath } from "../src/core/docs-default.ts";
import { gbrainInstallMarkerPath } from "../src/core/gbrain-install-record.ts";
import { m } from "../src/core/i18n.ts";
import { DISPLAY_NAME } from "../src/core/product.ts";
import { createEngineHandler, type EngineApiDeps } from "../src/serve/api.ts";
import { isBackupSpaceEnough, planBackup, runBackup } from "../src/uninstall/backup.ts";
import { scanLeftovers } from "../src/uninstall/leftovers.ts";
import { installManifestPath, readInstallManifest, recordCreated, recordCurrentFacts } from "../src/uninstall/manifest.ts";
import { buildUninstallPlan, type UninstallPlanView } from "../src/uninstall/plan.ts";
import { tempCtx } from "./engine-helpers.ts";

/** The reason line as the plan words it. */
const reasonOf = (key: string) => m(key, { product: DISPLAY_NAME });
const NOTHING = { settings: false, brain: false, ollama: false };
const kinds = (ctx: Ctx) => readInstallManifest(ctx).map((item) => item.kind);
const brainDirOf = (ctx: Ctx) => join(ctx.gbrainHome, ".gbrain");

/** A brain folder with one page in it. */
function makeBrain(ctx: Ctx): string {
  const dir = brainDirOf(ctx);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "config.json"), JSON.stringify({ engine: "pglite" }));
  writeFileSync(join(dir, "page.md"), "# a page the user wrote");
  return dir;
}

/** The plan the plan block of the screen and the command show, for these choices. */
const planFor = (ctx: Ctx, choices: Partial<typeof NOTHING>, freeBytes: number | null = null) => buildUninstallPlan(ctx, { ...NOTHING, ...choices }, { freeBytes: () => freeBytes });

describe("the list of what gbrain-dock created", () => {
  test("a brain nobody recorded is the user's: it is not on the list", () => {
    const ctx = tempCtx();
    makeBrain(ctx);
    expect(kinds(ctx)).not.toContain("brain-folder");
  });

  test("a recorded brain is on the list, and recording twice keeps one entry", () => {
    const ctx = tempCtx();
    const dir = makeBrain(ctx);
    recordCreated(ctx, "brain-folder", dir);
    recordCreated(ctx, "brain-folder", dir);
    const written = JSON.parse(readFileSync(installManifestPath(ctx), "utf8"));
    expect(written.items).toHaveLength(1);
    expect(readInstallManifest(ctx).find((item) => item.kind === "brain-folder")).toMatchObject({ ref: dir, origin: "recorded" });
  });

  test("a brain that appeared after gbrain-dock installed gbrain is gbrain-dock's; an older one is the user's", () => {
    const ctx = tempCtx();
    makeBrain(ctx);
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(gbrainInstallMarkerPath(ctx), JSON.stringify({ source: "dock-install", installedAt: new Date(Date.now() - 5_000).toISOString() }));
    expect(kinds(ctx)).toContain("brain-folder");
    // Installed an hour from now, so the brain folder is older than the install
    writeFileSync(gbrainInstallMarkerPath(ctx), JSON.stringify({ source: "dock-install", installedAt: new Date(Date.now() + 3_600_000).toISOString() }));
    expect(kinds(ctx)).not.toContain("brain-folder");
  });

  test("a gbrain installed at the user's request or of unknown origin proves nothing about the brain", () => {
    const ctx = tempCtx();
    makeBrain(ctx);
    for (const source of ["user-requested", "unverified-legacy"]) {
      writeFileSync(gbrainInstallMarkerPath(ctx), JSON.stringify({ source, installedAt: new Date(Date.now() - 5_000).toISOString() }));
      expect(kinds(ctx)).not.toContain("brain-folder");
    }
  });

  test("a start freezes what is proven, and leaves the user's brain out", () => {
    const ctx = tempCtx();
    makeBrain(ctx);
    expect(existsSync(installManifestPath(ctx))).toBe(false);
    recordCurrentFacts(ctx);
    const recorded = JSON.parse(readFileSync(installManifestPath(ctx), "utf8")).items.map((item: { kind: string }) => item.kind);
    expect(recorded).toContain("state-folder");
    expect(recorded).not.toContain("brain-folder");
    expect(readInstallManifest(ctx).find((item) => item.kind === "state-folder")?.origin).toBe("recorded");
    // A second start adds nothing
    recordCurrentFacts(ctx);
    expect(JSON.parse(readFileSync(installManifestPath(ctx), "utf8")).items).toHaveLength(recorded.length);
  });
});

describe("the plan", () => {
  test("the user's own brain stays even when brain deletion is asked, and the plan says why", async () => {
    const ctx = tempCtx();
    const dir = makeBrain(ctx);
    const plan = await planFor(ctx, { brain: true });
    expect(plan.brainDeleteDir).toBeNull();
    expect(plan.deletes.map((item) => item.id)).not.toContain("brain");
    expect(plan.keeps.find((item) => item.id === "brain")).toMatchObject({ path: dir, reason: reasonOf("uninstall.reason.notCreatedByDock") });
    expect(plan.backup.isNeeded).toBe(false);
  });

  test("a brain gbrain-dock made goes only when chosen, and is copied first", async () => {
    const ctx = tempCtx();
    const dir = makeBrain(ctx);
    recordCreated(ctx, "brain-folder", dir);
    const kept = await planFor(ctx, {});
    expect(kept.brainDeleteDir).toBeNull();
    expect(kept.keeps.find((item) => item.id === "brain")?.reason).toBe(reasonOf("uninstall.reason.dataChoice"));
    const chosen = await planFor(ctx, { brain: true });
    expect(chosen.brainDeleteDir).toBe(dir);
    expect(chosen.deletes.map((item) => item.id)).toContain("brain");
    expect(chosen.backup.sources.map((source) => source.label)).toEqual(["brain"]);
    expect(chosen.backup.bytes).toBeGreaterThan(0);
  });

  test("settings are kept by default and deleted (with a copy) when chosen", async () => {
    const ctx = tempCtx();
    expect((await planFor(ctx, {})).keeps.map((item) => item.id)).toContain("settings");
    const chosen = await planFor(ctx, { settings: true });
    expect(chosen.deletes.find((item) => item.id === "settings")?.path).toBe(ctx.stateDir);
    expect(chosen.backup.isNeeded).toBe(true);
    expect(chosen.backup.dir.startsWith(ctx.home)).toBe(true);
  });

  test("the documents folder is always kept", async () => {
    const ctx = tempCtx();
    mkdirSync(defaultDocsFolderPath(ctx), { recursive: true });
    const plan = await planFor(ctx, { settings: true, brain: true, ollama: true });
    expect(plan.keeps.find((item) => item.id === "documents")).toMatchObject({ path: defaultDocsFolderPath(ctx), reason: reasonOf("uninstall.reason.yourFiles") });
    expect(plan.deletes.map((item) => item.path)).not.toContain(defaultDocsFolderPath(ctx));
  });

  test("an Ollama nobody recorded as gbrain-dock's is kept even when Ollama deletion is asked", async () => {
    const ctx = tempCtx();
    mkdirSync(join(ctx.installDir, "ollama"), { recursive: true });
    const plan = await planFor(ctx, { ollama: true });
    expect(plan.deletes.map((item) => item.id)).not.toContain("ollama");
    expect(plan.keeps.map((item) => item.id)).toContain("your-ollama");
  });
});

describe("the copy before deleting", () => {
  test("it fits when the copy plus a margin is smaller than the free space", () => {
    expect(isBackupSpaceEnough(100, null)).toBe(true);
    expect(isBackupSpaceEnough(100, 10 * 1024 * 1024 * 1024)).toBe(true);
    expect(isBackupSpaceEnough(100, 150)).toBe(false);
    // The margin is 10 percent: 10 GB of data needs 11 GB free
    const gigabyte = 1024 ** 3;
    expect(isBackupSpaceEnough(10 * gigabyte, 10.5 * gigabyte)).toBe(false);
    expect(isBackupSpaceEnough(10 * gigabyte, 11.5 * gigabyte)).toBe(true);
  });

  test("a plan that does not fit says so", async () => {
    const ctx = tempCtx();
    const plan = await planBackup(ctx, { settings: true, brainDir: null }, { freeBytes: () => 10 });
    expect(plan).toMatchObject({ isNeeded: true, isEnoughSpace: false, freeBytes: 10 });
  });

  test("the copy holds settings and records, not logs or run files, and only the owner can open it", async () => {
    const ctx = tempCtx();
    mkdirSync(join(ctx.stateDir, "logs"), { recursive: true });
    mkdirSync(join(ctx.stateDir, "run"), { recursive: true });
    writeFileSync(join(ctx.stateDir, "logs", "gbrain-dock.log"), "log line");
    writeFileSync(join(ctx.stateDir, "run", "ui-token"), "token");
    writeFileSync(join(ctx.stateDir, "existing-gbrain.json"), JSON.stringify({ choice: "separate" }));
    const plan = await planBackup(ctx, { settings: true, brainDir: null }, { freeBytes: () => null });
    runBackup(plan);
    expect(existsSync(join(plan.dir, "settings", "config.json"))).toBe(true);
    expect(existsSync(join(plan.dir, "settings", "existing-gbrain.json"))).toBe(true);
    expect(existsSync(join(plan.dir, "settings", "logs"))).toBe(false);
    expect(existsSync(join(plan.dir, "settings", "run"))).toBe(false);
    if (process.platform !== "win32") expect(statSync(plan.dir).mode & 0o077).toBe(0);
  });
});

describe("the command", () => {
  const args = (flags: Record<string, boolean>) => ({ command: "uninstall", positionals: [], flags });
  /** Recorders for every step that would change the PC; the home is a temp folder, so nothing real is touched. */
  function recorders(ctx: Ctx, freeBytes: number | null) {
    const removed: string[] = [];
    const calls: string[] = [];
    const exists = (path: string) => existsSync(path);
    return {
      removed,
      calls,
      deps: {
        platform: "darwin",
        exists,
        removeHarness: async () => void calls.push("harness"),
        stopServe: async () => void calls.push("serve"),
        removeDir: (dir: string) => void removed.push(dir),
        stopProcesses: async () => {},
        reg: async () => ({ code: 0, stdout: "" }),
        plan: { freeBytes: () => freeBytes },
        leftovers: { exists: (path: string) => !removed.includes(path) && exists(path), processes: async () => [] },
      },
    };
  }
  const applying = (ctx: Ctx): Ctx => ({ ...ctx, apply: true, isolated: false });

  test("with too little disk room nothing is deleted and the copy is not started", async () => {
    const ctx = applying(tempCtx());
    const run = recorders(ctx, 10);
    await expect(uninstallCommand(ctx, args({ "remove-data": true }), run.deps)).rejects.toMatchObject({ code: "not_enough_disk_space" });
    expect(run.removed).toEqual([]);
    expect(run.calls).toEqual([]);
    expect(existsSync(ctx.stateDir)).toBe(true);
    expect(readdirSync(ctx.home).some((name) => name.startsWith("gbrain-dock-uninstall-backup-"))).toBe(false);
  });

  test("with room the copy is made before the data goes, and the uninstallResult names it", async () => {
    const ctx = applying(tempCtx());
    const run = recorders(ctx, null);
    const uninstallResult = await uninstallCommand(ctx, args({ "remove-data": true }), run.deps);
    const backup = (uninstallResult.data as { backup: { dir: string; bytes: number } }).backup;
    expect(uninstallResult.code).toBe("removed");
    expect(backup.bytes).toBeGreaterThan(0);
    expect(existsSync(join(backup.dir, "settings", "config.json"))).toBe(true);
    expect(run.removed).toContain(ctx.stateDir);
  });

  test("without a data choice nothing needs a copy", async () => {
    const ctx = applying(tempCtx());
    const run = recorders(ctx, 10);
    const uninstallResult = await uninstallCommand(ctx, args({}), run.deps);
    expect(uninstallResult.code).toBe("removed");
    expect((uninstallResult.data as { backup: unknown }).backup).toBeNull();
    expect(run.removed).not.toContain(ctx.stateDir);
  });

  test("the user's brain survives --remove-brain", async () => {
    const ctx = applying(tempCtx());
    const dir = makeBrain(ctx);
    const run = recorders(ctx, null);
    const uninstallResult = await uninstallCommand(ctx, args({ "remove-brain": true }), run.deps);
    expect(run.removed).not.toContain(dir);
    expect(existsSync(join(dir, "page.md"))).toBe(true);
    expect((uninstallResult.data as { plan: UninstallPlanView }).plan.keeps.map((item) => item.id)).toContain("brain");
  });

  test("a plan without --apply changes nothing and shows the plan", async () => {
    const ctx = { ...tempCtx(), isolated: false };
    const run = recorders(ctx, null);
    const uninstallResult = await uninstallCommand(ctx, args({ "remove-data": true }), run.deps);
    expect(uninstallResult.code).toBe("plan");
    expect(run.removed).toEqual([]);
    expect(run.calls).toEqual([]);
    expect((uninstallResult.data as { plan: UninstallPlanView }).plan.backup.isNeeded).toBe(true);
  });
});

describe("the check afterwards", () => {
  const plan = (deletes: Partial<UninstallPlanView["deletes"][number]>[], keeps: UninstallPlanView["keeps"] = []): UninstallPlanView => ({
    deletes: deletes.map((item) => ({ id: "x", label: "x", path: null, bytes: null, ...item })),
    keeps,
    backup: { dir: "", sources: [], bytes: 0, freeBytes: null, isNeeded: false, isEnoughSpace: true },
    brainDeleteDir: null,
  });
  const none = async () => [];

  test("a path that is still there is a leftover; a path that is gone is not", async () => {
    const ctx = tempCtx();
    const report = await scanLeftovers(ctx, plan([{ id: "program-folder", path: "/gone" }, { id: "settings", path: "/still" }]), { exists: (path) => path === "/still", processes: none });
    expect(report.leftovers).toEqual([{ kind: "path", ref: "/still" }]);
    expect(report.isProcessListChecked).toBe(true);
  });

  test("a folder that holds something kept is not a leftover", async () => {
    const ctx = tempCtx();
    const keep = { id: "your-ollama", label: "o", path: "/program/ollama", bytes: null, reason: "r" };
    const report = await scanLeftovers(ctx, plan([{ id: "program-folder", path: "/program" }], [keep]), { exists: () => true, processes: none });
    expect(report.leftovers).toEqual([]);
  });

  test("the running program of this very process is pending, not a leftover", async () => {
    const ctx = tempCtx();
    const report = await scanLeftovers(ctx, plan([{ id: "program-folder", path: "/program" }]), { exists: () => true, processes: none, pendingPaths: ["/program"] });
    expect(report).toMatchObject({ leftovers: [], pending: ["/program"] });
  });

  test("a process that runs from a deleted folder is a leftover, this process is not", async () => {
    const ctx = tempCtx();
    const rows = [
      { pid: 41, commandLine: "/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock serve --tray" },
      { pid: process.pid, commandLine: "/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock uninstall" },
      { pid: 42, commandLine: "/usr/bin/other" },
    ];
    const report = await scanLeftovers(ctx, plan([{ id: "app", path: "/Applications/GBrain-Dock.app" }]), { exists: () => false, processes: async () => rows });
    expect(report.leftovers.map((leftover) => leftover.kind)).toEqual(["process"]);
    expect(report.leftovers[0]!.ref.startsWith("41 ")).toBe(true);
  });

  test("an unreadable process list is said, not guessed", async () => {
    const ctx = tempCtx();
    const report = await scanLeftovers(ctx, plan([{ id: "app", path: "/x" }]), { exists: () => false, processes: async () => null });
    expect(report).toMatchObject({ leftovers: [], isProcessListChecked: false });
  });
});

describe("the engine route", () => {
  async function api(ctx: Ctx, body: unknown): Promise<{ status: number; result: CommandResult<UninstallPlanView & Record<string, unknown>> }> {
    const handler = createEngineHandler({ ctx, token: "ui", queue: {}, server: {}, fetch: async () => new Response("{}") } as unknown as EngineApiDeps);
    const response = await handler(new Request(`http://engine${ENGINE_API_PREFIX}/uninstall/plan`, { method: "POST", headers: { [ENGINE_TOKEN_HEADER]: "ui" }, body: JSON.stringify(body) }));
    return { status: response.status, result: (await response.json()) as CommandResult<UninstallPlanView & Record<string, unknown>> };
  }

  test("answers the same plan the command builds, and only reads", async () => {
    const ctx = tempCtx();
    const dir = makeBrain(ctx);
    const { result } = await api(ctx, { choices: { settings: true, brain: true } });
    expect(result.ok).toBe(true);
    expect(result.apply).toBe(false);
    const plan = result.data!;
    expect(plan.deletes.map((item) => item.id)).toContain("settings");
    expect(plan.keeps.find((item) => item.id === "brain")?.path).toBe(dir);
    expect(existsSync(join(dir, "page.md"))).toBe(true);
  });

  test("refuses a choice it does not know", async () => {
    const ctx = tempCtx();
    const { result } = await api(ctx, { choices: { everything: true } });
    expect(result.ok).toBe(false);
  });
});
