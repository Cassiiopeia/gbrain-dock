import { describe, expect, test } from "bun:test";
import { gbrainOfficialRunner } from "../src/commands/harness.ts";
import { fakeGbrain } from "./engine-helpers.ts";

describe("official harness steps", () => {
  test("harness apply runs gbrain setup through the gbrain runner with the profile environment", async () => {
    const envs: (Record<string, string> | undefined)[] = [];
    const gbrain = fakeGbrain(() => ({ exitCode: 0 }));
    const original = gbrain.run.bind(gbrain);
    gbrain.run = async (args, opts) => {
      envs.push(opts?.env);
      return original(args, opts);
    };
    const runner = gbrainOfficialRunner(gbrain);
    const result = await runner(["setup", "claude-code", "--instructions-only", "--json"], false, { CLAUDE_CONFIG_DIR: "", HOME: "H" });
    expect(result).toEqual({ ok: true, detail: "gbrain setup claude-code finished" });
    expect(gbrain.calls).toEqual([["setup", "claude-code", "--instructions-only", "--json"]]);
    expect(envs).toEqual([{ CLAUDE_CONFIG_DIR: "", HOME: "H" }]);
  });

  test("a failed check in gbrain's --json report is the reason shown", async () => {
    const report = { harness: "claude-code", turn_hook_check: { ok: false, reason: "hook_failed", message: 'the UserPromptSubmit hook exited non-zero (Executable not found in $PATH: "sh")' } };
    const runner = gbrainOfficialRunner(fakeGbrain(() => ({ exitCode: 1, stdout: "Target (Claude Code): CLAUDE.md", json: report })));
    expect((await runner(["setup", "claude-code"], false)).detail).toBe('gbrain setup claude-code exited 1: the UserPromptSubmit hook exited non-zero (Executable not found in $PATH: "sh")');
  });

  test("a failing gbrain setup reports its exit code and last line", async () => {
    const runner = gbrainOfficialRunner(fakeGbrain(() => ({ exitCode: 2, stderr: "warn\nno CLAUDE.md folder\n" })));
    expect(await runner(["setup", "claude-code"], false)).toEqual({ ok: false, detail: "gbrain setup claude-code exited 2: no CLAUDE.md folder" });
  });
});
