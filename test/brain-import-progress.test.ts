import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { applyBrainImportWithProgress, stagingFolderOf, type CopyProgress } from "../src/onboarding/brain-import-progress.ts";
import { planBrainImport, undoBrainImport } from "../src/onboarding/brain-import.ts";

describe("copy of a brain with progress (user data)", () => {
  const root = mkdtempSync(join(tmpdir(), "brain-progress-"));
  const source = join(root, "old", ".gbrain");
  mkdirSync(join(source, "brain.pglite", "base"), { recursive: true });
  // Several files and one larger one, so the copy reports more than one step
  writeFileSync(join(source, "brain.pglite", "base", "big"), Buffer.alloc(1024 * 1024, 7));
  for (let index = 0; index < 5; index++) writeFileSync(join(source, "brain.pglite", "base", `page${index}`), `made-up page ${index}`);
  mkdirSync(join(source, "brain.pglite", "empty-folder"));
  writeFileSync(join(source, "config.json"), JSON.stringify({ engine: "pglite", database_path: join(source, "brain.pglite") }));
  const ctx = makeCtx({ home: join(root, "home") });
  const idle = async () => ({ isInUse: false, holder: null });
  const ledgerFolder = join(root, "ledger");
  mkdirSync(ledgerFolder, { recursive: true });

  test("bytes only grow, end at the total, and undo removes the copy", async () => {
    const target = join(root, "new1", ".gbrain");
    const plan = await planBrainImport(ctx, source, target, idle);
    const seen: CopyProgress[] = [];
    const ledger = await applyBrainImportWithProgress(ctx, plan, ledgerFolder, { signal: new AbortController().signal, onProgress: (progress) => seen.push(progress) });
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every((progress, index) => index === 0 || progress.copiedBytes >= seen[index - 1]!.copiedBytes)).toBe(true);
    expect(seen.at(-1)!.copiedBytes).toBe(seen.at(-1)!.totalBytes);
    expect(seen.at(-1)!.phase).toBe("check");
    expect(existsSync(stagingFolderOf(target))).toBe(false);
    undoBrainImport(ledgerFolder);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(join(source, "config.json"))).toBe(true);
  });

  test("folder modes and empty folders are kept (PGlite needs both)", async () => {
    chmodSync(join(source, "brain.pglite"), 0o700);
    const target = join(root, "new3", ".gbrain");
    const plan = await planBrainImport(ctx, source, target, idle);
    await applyBrainImportWithProgress(ctx, plan, ledgerFolder, { signal: new AbortController().signal, onProgress: () => {} });
    // Windows has no folder modes
    if (process.platform !== "win32") expect(statSync(join(target, "brain.pglite")).mode & 0o777).toBe(0o700);
    expect(statSync(join(target, "brain.pglite", "empty-folder")).isDirectory()).toBe(true);
    undoBrainImport(ledgerFolder);
  });

  test("a copy stopped halfway leaves no half copy and no ledger; the original stays", async () => {
    const target = join(root, "new2", ".gbrain");
    const plan = await planBrainImport(ctx, source, target, idle);
    const controller = new AbortController();
    const run = applyBrainImportWithProgress(ctx, plan, ledgerFolder, { signal: controller.signal, onProgress: (progress) => { if (progress.copiedBytes > 0) controller.abort(); } });
    await expect(run).rejects.toThrow(/stopped/);
    expect(existsSync(target)).toBe(false);
    expect(existsSync(stagingFolderOf(target))).toBe(false);
    expect(readdirSync(ledgerFolder)).toEqual([]);
    expect(existsSync(join(source, "brain.pglite", "base", "big"))).toBe(true);
    expect(() => undoBrainImport(ledgerFolder)).toThrow(/no import is recorded/);
  });
});
