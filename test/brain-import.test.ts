import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeCtx } from "../src/core/context.ts";
import { removeCodexServer } from "../src/onboarding/brain-repoint.ts";
import { applyBrainImport, planBrainImport, undoBrainImport } from "../src/onboarding/brain-import.ts";

/** Hash of every file under a folder: proves the source was not written. */
function folderHash(folder: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (lstatSync(path).isDirectory()) walk(path);
      else hash.update(path.slice(folder.length)).update(readFileSync(path));
    }
  };
  walk(folder);
  return hash.digest("hex");
}

describe("bring an existing brain over by copy", () => {
  const root = mkdtempSync(join(tmpdir(), "brain-import-"));
  const source = join(root, "old", ".gbrain");
  mkdirSync(join(source, "brain.pglite", "base"), { recursive: true });
  writeFileSync(join(source, "brain.pglite", "base", "page"), "made-up page data");
  writeFileSync(join(source, "config.json"), JSON.stringify({ engine: "pglite", database_path: join(source, "brain.pglite") }));
  const ctx = makeCtx({ home: join(root, "home") });
  const idle = async () => ({ isInUse: false, holder: null });

  test("a source in use blocks the run and names the holder", async () => {
    const busy = async () => ({ isInUse: true, holder: { pid: 4242, subcommand: "serve" } });
    await expect(planBrainImport(ctx, source, join(root, "new", ".gbrain"), busy)).rejects.toThrow(/pid 4242/);
  });

  test("an unknown lock answer counts as in use: nothing is copied", async () => {
    const unknown = async () => ({ isInUse: null, holder: null });
    await expect(planBrainImport(ctx, source, join(root, "new2", ".gbrain"), unknown)).rejects.toThrow(/cannot be told/);
  });

  test("copy leaves the source byte-identical, config points at the copy, undo removes only the copy", async () => {
    const target = join(root, "new", ".gbrain");
    const sourceBefore = folderHash(source);
    const ledgerFolder = join(root, "ledger");
    mkdirSync(ledgerFolder);
    const ledger = applyBrainImport(ctx, await planBrainImport(ctx, source, target, idle), ledgerFolder);
    expect(ledger.fileCount).toBe(2);
    expect(JSON.parse(readFileSync(join(target, "config.json"), "utf8")).database_path).toBe(join(target, "brain.pglite"));
    expect(folderHash(source)).toBe(sourceBefore);
    // A second import into the same place never replaces it
    await expect(planBrainImport(ctx, source, target, idle)).rejects.toThrow(/already exists/);
    undoBrainImport(ledgerFolder);
    expect(existsSync(target)).toBe(false);
    expect(folderHash(source)).toBe(sourceBefore);
  });
});

describe("repoint tools off the old brain", () => {
  test("removes only the gbrain block of a Codex config, other servers and settings stay", () => {
    const text = '[model]\nname = "x"\n\n[mcp_servers.gbrain]\ncommand = "gbrain"\n\n[mcp_servers.gbrain.env]\nGBRAIN_HOME = "/h"\n\n[mcp_servers.other]\ncommand = "y"\n';
    const out = removeCodexServer(text, "gbrain");
    expect(out).toContain("[model]");
    expect(out).toContain("[mcp_servers.other]");
    expect(out).not.toContain("GBRAIN_HOME");
    expect(out).not.toContain("[mcp_servers.gbrain]");
  });
});
