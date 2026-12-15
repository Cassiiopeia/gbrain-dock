import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePortFlag, run } from "../src/cli.ts";

describe("--port flag", () => {
  test("accepts a TCP port and an absent flag", () => {
    expect(parsePortFlag("4000")).toBe(4000);
    expect(parsePortFlag(undefined)).toBeUndefined();
  });

  test("rejects values that are not TCP ports", () => {
    for (const bad of ["99999", "-1", "0", "abc", "40.5"]) {
      expect(() => parsePortFlag(bad)).toThrow("--port must be a TCP port");
    }
  });

  test("a bad --port fails the run with exit 1", async () => {
    const home = mkdtempSync(join(tmpdir(), "gbrain-dock-port-"));
    const { result, exitCode } = await run(["status", "--port", "99999", "--home", home]);
    expect(exitCode).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.code).toBe("bad_arguments");
  });
});
