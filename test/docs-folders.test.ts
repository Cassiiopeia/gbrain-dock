// Docs folder model: conversion of the older settings, "*" expansion, the <home>\gbrain default and per-folder state.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyConfigPatch } from "../src/commands/config.ts";
import { runSetup } from "../src/commands/setup.ts";
import { configPath, loadConfig } from "../src/core/config.ts";
import { defaultDocsFolderPath, isDefaultDocsDecided, legacyDefaultDocsFolderPath, moveLegacyDefaultDocsFolder } from "../src/core/docs-default.ts";
import { docsPathProblem, expandDocsPath, migrateDocsConfig } from "../src/core/docs-folders.ts";
import { docsFolderStatus } from "../src/maintenance/docs-status.ts";
import { markImported } from "../src/maintenance/ingest.ts";
import { fakeFetch, fakeGbrain, tempCtx } from "./engine-helpers.ts";

const FREE_PORTS = { inUse: async () => false, freePort: async () => null };
const slash = (path: string) => path.replace(/\\/g, "/");

describe("migrateDocsConfig", () => {
  test("copyDocsRoots become entries of their own; the copy inside a docs folder becomes an exclude", () => {
    const raw: Record<string, unknown> = {
      docsFolders: ["D:/docs"],
      ingest: { source: "common", workers: 2, copyDocsRoots: ["D:/wt/*/docs/team"], copyDocsTarget: "D:/docs/ㄱ_레포문서" },
    };
    expect(migrateDocsConfig(raw)).toBe(true);
    expect(raw.docsFolders).toEqual([
      { path: "D:/docs", source: "common", extensions: [".md"], exclude: ["ㄱ_레포문서"] },
      { path: "D:/wt/*/docs/team", source: "common", extensions: [".md"] },
    ]);
    expect(raw.ingest).toEqual({ source: "common", workers: 2 });
    expect(migrateDocsConfig(raw)).toBe(false);
  });

  test("sourceFolders keep their source; a docs folder that is the copy itself is dropped; duplicates merge", () => {
    const raw: Record<string, unknown> = {
      docsFolders: ["D:/notes", "D:/copy", "D:/Notes"],
      ingest: { source: "team", sourceFolders: ["default=D:/facts", "broken", "=D:/x", "team=D:/notes"], copyDocsRoots: ["D:/repo/docs"], copyDocsTarget: "D:/copy" },
    };
    migrateDocsConfig(raw);
    const paths = (raw.docsFolders as { path: string; source: string }[]).map((entry) => `${entry.source}:${entry.path}`);
    expect(paths).toEqual([
      "team:D:/notes",
      ...(process.platform === "win32" ? [] : ["team:D:/Notes"]),
      "default:D:/facts",
      "team:D:/repo/docs",
    ]);
  });

  test("a copy target without roots never copied anything: nothing is excluded", () => {
    const raw: Record<string, unknown> = { docsFolders: ["D:/docs"], ingest: { copyDocsRoots: [], copyDocsTarget: "D:/docs/copy" } };
    migrateDocsConfig(raw);
    expect(raw.docsFolders).toEqual([{ path: "D:/docs", source: "common", extensions: [".md"] }]);
  });

  test("loadConfig converts once: the file is rewritten in the new form and the original kept", () => {
    const ctx = tempCtx({ config: { docsFolders: ["D:/docs"], ingest: { source: "common", copyDocsRoots: ["D:/wt/*/docs"], copyDocsTarget: "D:/docs/copy" } } });
    expect(ctx.config.docsFolders.map((entry) => entry.path)).toEqual(["D:/docs", "D:/wt/*/docs"]);
    const saved = JSON.parse(readFileSync(configPath(ctx.stateDir), "utf8"));
    expect(saved.docsFolders[0]).toEqual({ path: "D:/docs", source: "common", extensions: [".md"], exclude: ["copy"] });
    expect(saved.ingest).toEqual({ source: "common" });
    expect(JSON.parse(readFileSync(`${configPath(ctx.stateDir)}.pre-docs-folders`, "utf8")).ingest.copyDocsTarget).toBe("D:/docs/copy");
  });

  test("a config write drops the older keys, so a removed entry does not come back", () => {
    const ctx = tempCtx();
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(configPath(ctx.stateDir), JSON.stringify({ docsFolders: ["D:/docs"], ingest: { copyDocsRoots: ["D:/wt/*/docs"], copyDocsTarget: "D:/docs/copy" } }));
    applyConfigPatch(ctx, { docsFolders: ["D:/docs"] });
    const saved = JSON.parse(readFileSync(configPath(ctx.stateDir), "utf8"));
    expect(saved.ingest.copyDocsRoots).toBeUndefined();
    expect(loadConfig(ctx.stateDir).docsFolders).toEqual([{ path: "D:/docs", source: "common", extensions: [".md"] }]);
    expect(() => applyConfigPatch(ctx, { docsFolders: [{ path: "D:/a", source: "bad source" }] })).toThrow("source");
    expect(() => applyConfigPatch(ctx, { docsFolders: ["D:/a*/docs"] })).toThrow("whole path level");
  });
});

describe("docs paths", () => {
  test("problems: empty, relative, partial or repeated wildcards", () => {
    expect(docsPathProblem("")).toContain("Enter");
    expect(docsPathProblem("docs")).toContain("absolute path");
    expect(docsPathProblem("D:/a/*/b/*")).toContain("only once");
    expect(docsPathProblem("D:/a/b*")).toContain("whole path level");
    expect(docsPathProblem("D:\\wt\\*\\docs")).toBeNull();
  });

  test("\"*\" expands one level (dot folders skipped), also at the end; a plain path is kept even when missing", () => {
    const root = slash(mkdtempSync(join(tmpdir(), "gbrain-dock-docs-")));
    for (const name of ["b", "a", ".git"]) mkdirSync(join(root, name, "docs"), { recursive: true });
    mkdirSync(join(root, "c"));
    writeFileSync(join(root, "file.md"), "x");
    expect(expandDocsPath(`${root}/*/docs`)).toEqual([`${root}/a/docs`, `${root}/b/docs`]);
    expect(expandDocsPath(`${root}/*`)).toEqual([`${root}/a`, `${root}/b`, `${root}/c`]);
    expect(expandDocsPath(`${root}/none/*`)).toEqual([]);
    expect(expandDocsPath(`${root}/none`)).toEqual([`${root}/none`]);
  });
});

describe("default docs folder", () => {
  test("first setup creates <home>\\gbrain under the (isolated) home and registers it once", async () => {
    const ctx = { ...tempCtx(), apply: true };
    const folder = defaultDocsFolderPath(ctx);
    expect(folder).toBe(join(ctx.home, "gbrain"));
    const deps = { gbrain: fakeGbrain(() => ({}), false), engine: null, fetch: fakeFetch({}), ports: FREE_PORTS };
    const plan = await runSetup({ ...ctx, apply: false }, {}, deps);
    expect(plan.steps.find((step) => step.id === "config")?.detail).toContain("default folder");
    await runSetup(ctx, {}, deps);
    expect(existsSync(folder)).toBe(true);
    expect(loadConfig(ctx.stateDir).docsFolders).toEqual([{ path: folder, source: "common", extensions: [".md"] }]);
    expect(isDefaultDocsDecided(ctx)).toBe(true);

    applyConfigPatch(ctx, { docsFolders: [] });
    ctx.config = loadConfig(ctx.stateDir);
    const again = await runSetup({ ...ctx, apply: false }, {}, deps);
    expect(again.steps.find((step) => step.id === "config")?.kind).toBe("none");
  });

  test("an install that already has folders is left alone and never gets the default later", async () => {
    const ctx = { ...tempCtx({ config: { docsFolders: [{ path: "D:/team" }] } }), apply: true };
    const deps = { gbrain: fakeGbrain(() => ({}), false), engine: null, fetch: fakeFetch({}), ports: FREE_PORTS };
    await runSetup(ctx, {}, deps);
    expect(existsSync(defaultDocsFolderPath(ctx))).toBe(false);
    expect(isDefaultDocsDecided(ctx)).toBe(true);
    expect(loadConfig(ctx.stateDir).docsFolders.map((entry) => entry.path)).toEqual(["D:/team"]);
  });
});

describe("legacy default docs folder (<home>\\Documents\\gbrain)", () => {
  /** An install made by an earlier release: the old default registered and recorded, optionally holding a file. */
  function legacyInstall(homeName: string, withFile: boolean) {
    const base = tempCtx();
    const home = join(base.home, homeName);
    const ctx = { ...base, home };
    const legacy = legacyDefaultDocsFolderPath(ctx);
    mkdirSync(legacy, { recursive: true });
    if (withFile) writeFileSync(join(legacy, "회의록.md"), "# 메모\n");
    mkdirSync(ctx.stateDir, { recursive: true });
    writeFileSync(configPath(ctx.stateDir), JSON.stringify({ docsFolders: [{ path: legacy, source: "common", extensions: [".md"] }, { path: "D:/team" }] }));
    writeFileSync(join(ctx.stateDir, "docs-default.json"), JSON.stringify({ version: 1, decidedAt: "2026-12-01T00:00:00Z", added: legacy }));
    ctx.config = loadConfig(ctx.stateDir);
    return { ctx, legacy };
  }

  test("an empty old default moves to <home>\\gbrain, also under a home with a space and Hangul; the old folder goes", () => {
    for (const homeName of ["user", "홍 길동"]) {
      const { ctx, legacy } = legacyInstall(homeName, false);
      expect(moveLegacyDefaultDocsFolder(ctx)).toBe("moved");
      const target = join(ctx.home, "gbrain");
      expect(existsSync(target)).toBe(true);
      expect(existsSync(legacy)).toBe(false);
      expect(loadConfig(ctx.stateDir).docsFolders.map((entry) => entry.path)).toEqual([target, "D:/team"]);
      expect(JSON.parse(readFileSync(join(ctx.stateDir, "docs-default.json"), "utf8")).added).toBe(target);
      ctx.config = loadConfig(ctx.stateDir);
      expect(moveLegacyDefaultDocsFolder(ctx)).toBe("none");
    }
  });

  test("an old default holding files stays registered and untouched; no new default is added", () => {
    const { ctx, legacy } = legacyInstall("홍 길동", true);
    expect(moveLegacyDefaultDocsFolder(ctx)).toBe("kept");
    expect(existsSync(join(legacy, "회의록.md"))).toBe(true);
    expect(existsSync(join(ctx.home, "gbrain"))).toBe(false);
    expect(loadConfig(ctx.stateDir).docsFolders.map((entry) => entry.path)).toEqual([legacy, "D:/team"]);
  });

  test("a Documents\\gbrain the user registered (not the recorded default) is left alone", () => {
    const { ctx, legacy } = legacyInstall("user", false);
    writeFileSync(join(ctx.stateDir, "docs-default.json"), JSON.stringify({ version: 1, decidedAt: "2026-12-01T00:00:00Z", added: null }));
    expect(moveLegacyDefaultDocsFolder(ctx)).toBe("none");
    expect(existsSync(legacy)).toBe(true);
  });
});

describe("docsFolderStatus", () => {
  test("counts and times come from the state file; a running import marks its folders; missing folders are muted, not failures", () => {
    const ctx = tempCtx();
    const docs = slash(join(ctx.home, "docs"));
    mkdirSync(docs);
    ctx.config.docsFolders = [
      { path: docs, source: "common", extensions: [".md"] },
      { path: slash(join(ctx.home, "gone")), source: "common", extensions: [".md"] },
      { path: slash(defaultDocsFolderPath(ctx)), source: "common", extensions: [".md"] },
    ];
    markImported(ctx, { source: "common", folder: docs }, "f", 7);
    const idle = docsFolderStatus(ctx, ctx.config, null);
    expect(idle[0]).toMatchObject({ wildcard: false, isDefault: false, targets: [{ folder: docs, status: "idle", docCount: 7, error: null }] });
    expect(idle[0].targets[0].lastIndexedAt).toBeString();
    expect(idle[1].targets[0]).toMatchObject({ status: "missing", error: "Folder not found." });
    expect(idle[2].isDefault).toBe(true);

    const run = { trigger: "manual" as const, startedAt: "", finishedAt: null, steps: [{ name: "import", result: "running", seconds: 0, detail: `common: ${docs}` }], issues: [], importing: [{ source: "common", folder: docs }] };
    const busy = docsFolderStatus(ctx, ctx.config, run);
    expect(busy.map((entry) => entry.targets[0].status)).toEqual(["indexing", "missing", "missing"]);
    run.steps[0].result = "ok";
    expect(docsFolderStatus(ctx, ctx.config, run)[0].targets[0].status).toBe("idle");
  });
});
