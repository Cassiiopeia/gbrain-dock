import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.ts";
import { ENGINE_ROUTES } from "../src/core/contract.ts";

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

test("help lists every CLI command named in ENGINE_ROUTES", async () => {
  const home = mkdtempSync(join(tmpdir(), "dock-help-routes-"));
  try {
    const { result, exitCode } = await run(["help", "--home", home]);
    expect(result.code).toBe("help");
    expect(exitCode).toBe(0);
    const commands = (result.data as { commands: Record<string, string> }).commands;
    for (const route of ENGINE_ROUTES) {
      if (!route.cli.startsWith("gbrain-dock ")) continue;
      const command = route.cli.slice("gbrain-dock ".length).trim().split(/\s+/)[0];
      expect(commands).toHaveProperty(command);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
