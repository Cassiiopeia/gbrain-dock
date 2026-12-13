import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.ts";

// A help flag after a command must not run it
test.each(["serve --help", "serve -h", "setup --install --apply --help", "uninstall --apply --help"])("%s prints help only", async (line) => {
  const home = mkdtempSync(join(tmpdir(), "dock-help-"));
  try {
    const { result, exitCode } = await run([...line.split(" "), "--home", home]);
    expect(result.code).toBe("help");
    expect(exitCode).toBe(0);
    expect(readdirSync(home)).toEqual([]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
