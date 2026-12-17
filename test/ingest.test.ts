// Ingest helpers: target list ("*" expansion), folder fingerprints and change tracking, import args, CLI step logging.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EMBED_ARGS,
  changedTargets,
  folderFingerprint,
  importArgs,
  ingestStatePath,
  ingestTargets,
  maintenanceLogPath,
  markFailed,
  markImported,
  markUnchanged,
  readIngestState,
  rotateLog,
  runCliStep,
  scanFolder,
  targetKey,
  type IngestTarget,
} from "../src/maintenance/ingest.ts";
import { fakeGbrain, tempCtx } from "./engine-helpers.ts";

const dir = () => mkdtempSync(join(tmpdir(), "gbrain-dock-ingest-"));

const target = (folder: string, source = "common", extra: Partial<IngestTarget> = {}): IngestTarget => ({ source, folder, entry: folder, extensions: [".md"], exclude: [], ...extra });

describe("ingestTargets", () => {
  test("entries keep their source, \"*\" expands one level, duplicates dropped, filters by source and folder", () => {
    const root = dir().replace(/\\/g, "/");
    for (const name of ["a", "b", ".hidden"]) mkdirSync(join(root, "wt", name, "docs"), { recursive: true });
    mkdirSync(join(root, "wt", "c"), { recursive: true });
    writeFileSync(join(root, "wt", "file.md"), "x");
    const ctx = tempCtx({
      config: {
        docsFolders: [
          { path: `${root}/docs`, source: "common" },
          { path: `${root}/Docs` },
          { path: `${root}/team`, source: "team", extensions: [".md", ".mdx", ".txt"] },
          { path: `${root}/wt/*/docs`, source: "repo" },
        ],
      },
    });
    const targets = ingestTargets(ctx.config);
    expect(targets.map((t) => [t.source, t.folder])).toEqual([
      ["common", `${root}/docs`],
      ...(process.platform === "win32" ? [] : [["common", `${root}/Docs`]]),
      ["team", `${root}/team`],
      ["repo", `${root}/wt/a/docs`],
      ["repo", `${root}/wt/b/docs`],
    ]);
    expect(targets.find((t) => t.source === "team")?.extensions).toEqual([".md", ".mdx"]);
    expect(targets.find((t) => t.source === "repo")?.entry).toBe(`${root}/wt/*/docs`);
    expect(ingestTargets(ctx.config, { source: "team" }).map((t) => t.folder)).toEqual([`${root}/team`]);
    expect(ingestTargets(ctx.config, { folder: `${root}/wt/*/docs` }).length).toBe(2);
    expect(ingestTargets(ctx.config, { folder: `${root}/wt/b/docs` }).map((t) => t.folder)).toEqual([`${root}/wt/b/docs`]);
  });
});

describe("fingerprints", () => {
  test("missing folder is null; content, size and mtime changes alter it; dot folders and node_modules do not", () => {
    const root = dir();
    expect(folderFingerprint(join(root, "none"))).toBeNull();
    const folder = join(root, "docs");
    mkdirSync(join(folder, "sub"), { recursive: true });
    writeFileSync(join(folder, "sub", "a.md"), "a");
    const first = folderFingerprint(folder);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(folderFingerprint(folder)).toBe(first);

    mkdirSync(join(folder, ".git"), { recursive: true });
    writeFileSync(join(folder, ".git", "HEAD"), "x");
    mkdirSync(join(folder, "node_modules", "p"), { recursive: true });
    writeFileSync(join(folder, "node_modules", "p", "i.js"), "x");
    expect(folderFingerprint(folder)).toBe(first);

    utimesSync(join(folder, "sub", "a.md"), 1_000_000, 1_000_000);
    const touched = folderFingerprint(folder);
    expect(touched).not.toBe(first);
    writeFileSync(join(folder, "b.md"), "b");
    expect(folderFingerprint(folder)).not.toBe(touched);
  });

  test("only files with the extensions count; excluded subfolders are left out", () => {
    const folder = join(dir(), "docs");
    mkdirSync(join(folder, "copy", "deep"), { recursive: true });
    writeFileSync(join(folder, "a.md"), "a");
    writeFileSync(join(folder, "b.MDX"), "b");
    const opts = { extensions: [".md", ".mdx"], exclude: ["copy"] };
    const first = scanFolder(folder, opts)!;
    expect(first.docCount).toBe(2);
    writeFileSync(join(folder, "picture.png"), "png");
    writeFileSync(join(folder, "copy", "deep", "old.md"), "old");
    expect(scanFolder(folder, opts)).toEqual(first);
    expect(scanFolder(folder, { extensions: [".md"] })!.docCount).toBe(2);
    expect(scanFolder(folder)!.docCount).toBe(4);
  });

  test("changedTargets compares against the last successful import; state keeps counts, checks and errors", () => {
    const ctx = tempCtx();
    const root = dir();
    const a = target(join(root, "a"));
    const b = target(join(root, "b"));
    const gone = target(join(root, "gone"));
    mkdirSync(a.folder);
    mkdirSync(b.folder);
    writeFileSync(join(a.folder, "x.md"), "x");

    const first = changedTargets(ctx, [a, b, gone]);
    expect(first.changed.map((t) => [t.folder, t.docCount])).toEqual([[a.folder, 1], [b.folder, 0]]);
    expect(first.missing).toEqual([gone]);
    expect(existsSync(ingestStatePath(ctx))).toBe(false);

    markImported(ctx, a, first.changed[0]!.fingerprint, first.changed[0]!.docCount);
    const second = changedTargets(ctx, [a, b]);
    expect(second.unchanged).toEqual([{ ...a, docCount: 1 }]);
    expect(second.changed.map((t) => t.folder)).toEqual([b.folder]);

    writeFileSync(join(a.folder, "y.md"), "y");
    expect(changedTargets(ctx, [a]).changed.length).toBe(1);
    expect(changedTargets(ctx, [{ ...a, source: "other" }]).changed.length).toBe(1);
    const state = JSON.parse(readFileSync(ingestStatePath(ctx), "utf8"));
    expect(state.version).toBe(1);
    expect(Object.values(state.targets)).toHaveLength(1);
    expect(readIngestState(ctx)[targetKey(a)]?.docCount).toBe(1);

    markFailed(ctx, a, "import: 종료 코드 1");
    markFailed(ctx, gone, "폴더를 찾을 수 없습니다.");
    const failed = readIngestState(ctx);
    expect(failed[targetKey(a)]).toMatchObject({ error: "import: 종료 코드 1", docCount: 1 });
    expect(failed[targetKey(gone)]).toMatchObject({ fingerprint: "", importedAt: "", error: "폴더를 찾을 수 없습니다." });
    expect(changedTargets(ctx, [a]).changed.length).toBe(1);

    markUnchanged(ctx, [{ ...a, docCount: 2 }]);
    const checked = readIngestState(ctx)[targetKey(a)]!;
    expect(checked.docCount).toBe(2);
    expect(checked.checkedAt).toBeString();
    expect(checked.error).toBeUndefined();
  });
});

describe("gbrain args", () => {
  test("import args follow the ingest config", () => {
    const ctx = tempCtx();
    const target = { source: "common", folder: "D:/docs/notes" };
    expect(importArgs(ctx.config, target)).toEqual(["import", "D:/docs/notes", "--source", "common", "--allow-noncanonical-root", "--workers", "4"]);
    const plain = tempCtx({ config: { ingest: { allowNoncanonicalRoot: false, workers: 2 } } });
    expect(importArgs(plain.config, target)).toEqual(["import", "D:/docs/notes", "--source", "common", "--workers", "2"]);
    expect(EMBED_ARGS).toEqual(["embed", "--stale"]);
  });
});

describe("runCliStep", () => {
  const clock = () => {
    let t = new Date(2026, 11, 4, 12, 0, 5).getTime();
    return () => {
      const d = new Date(t);
      t += 3000;
      return d;
    };
  };

  test("ok: header and output appended, timeout passed through", async () => {
    const ctx = tempCtx();
    const log = maintenanceLogPath(ctx);
    let seenTimeout: number | undefined;
    const gbrain = fakeGbrain(() => ({ stdout: "imported 3\n", stderr: "warn\n" }));
    const original = gbrain.run.bind(gbrain);
    gbrain.run = (args, opts) => {
      seenTimeout = opts?.timeoutMs;
      return original(args, opts);
    };
    const step = await runCliStep(gbrain, "embed", EMBED_ARGS, 1_800_000, log, clock());
    expect(step).toEqual({ name: "embed", result: "ok", seconds: 3, detail: null, ok: true, issue: null });
    expect(seenTimeout).toBe(1_800_000);
    expect(readFileSync(log, "utf8")).toBe("\n=== 2026-12-04 12:00:05 gbrain embed --stale\nimported 3\nwarn\n");

    await runCliStep(gbrain, "embed", EMBED_ARGS, 1000, log, clock());
    expect(readFileSync(log, "utf8").split("=== ").length).toBe(3);
  });

  test("nonzero exit and timeout become issues", async () => {
    const ctx = tempCtx();
    const log = maintenanceLogPath(ctx);
    const failing = fakeGbrain(() => ({ exitCode: 2 }));
    const exit = await runCliStep(failing, "import", ["import", "x"], 900_000, log, clock());
    expect(exit.result).toBe("exit 2");
    expect(exit.ok).toBe(false);
    expect(exit.issue).toBe("import: stopped with an error (see the logs)");

    const slow = fakeGbrain(() => ({ exitCode: 1, timedOut: true }));
    const timeout = await runCliStep(slow, "import", ["import", "x"], 900_000, log, clock());
    expect(timeout.result).toBe("timeout");
    expect(timeout.issue).toBe("import: stopped after 15 min");
  });

  test("a runner that throws gives result failed", async () => {
    const ctx = tempCtx();
    const gbrain = fakeGbrain(() => {
      throw new Error("spawn EPERM");
    });
    const step = await runCliStep(gbrain, "import", ["import"], 1000, maintenanceLogPath(ctx), clock());
    expect(step.result).toBe("failed");
    expect(step.detail).toBe("spawn EPERM");
    expect(step.issue).toContain("spawn EPERM");
  });

  test("rotateLog moves a large log to .1 and leaves a small one", () => {
    const root = dir();
    const log = join(root, "m.log");
    expect(rotateLog(log, 10)).toBeNull();
    writeFileSync(log, "12345");
    expect(rotateLog(log, 10)).toBeNull();
    expect(existsSync(log)).toBe(true);
    writeFileSync(log, "0123456789AB");
    writeFileSync(`${log}.1`, "old");
    expect(rotateLog(log, 10)).toBeNull();
    expect(existsSync(log)).toBe(false);
    expect(readFileSync(`${log}.1`, "utf8")).toBe("0123456789AB");
  });
});

test("a symlinked folder is imported by its resolved path, a plain one as configured", () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "gbd-link-"))); // native: long names on Windows
  mkdirSync(join(root, "real"));
  symlinkSync(join(root, "real"), join(root, "linked"), "junction");
  const config = tempCtx().config;
  const argOf = (folder: string) => importArgs(config, { source: "common", folder })[1];
  expect(argOf(join(root, "linked"))).toBe(join(root, "real"));
  expect(argOf(join(root, "real"))).toBe(join(root, "real"));
});
