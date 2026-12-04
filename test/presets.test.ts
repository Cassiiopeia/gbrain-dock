// Every examples/presets/*.json loads as a config.json and names a known provider.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/core/config.ts";
import { isProvider } from "../src/core/llm.ts";

const dir = join(import.meta.dir, "..", "examples", "presets");

describe("examples/presets", () => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json"))) {
    test(`${file} loads as config.json`, () => {
      const stateDir = mkdtempSync(join(tmpdir(), "gbd-preset-"));
      try {
        copyFileSync(join(dir, file), join(stateDir, "config.json"));
        const config = loadConfig(stateDir);
        expect(isProvider(config.ai.provider)).toBe(true);
        expect(config.network.verifyTls).toBe(true);
        expect(JSON.stringify(config)).not.toMatch(/sk-|api[_-]?key"\s*:\s*"[^"]/i);
      } finally {
        rmSync(stateDir, { recursive: true, force: true });
      }
    });
  }
});
