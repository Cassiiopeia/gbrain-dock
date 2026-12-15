import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { autostartChoicePath, autostartValue, ensureDefaultAutostart, readAutostartChoice, RUN_KEY, RUN_VALUE, setAutostart, type RegRunner } from "../src/core/autostart.ts";
import type { Ctx } from "../src/core/context.ts";
import { autostartCommand } from "../src/commands/autostart.ts";
import { launchCommand, type DetachedChild } from "../src/commands/launch.ts";
import { parseArgs } from "../src/cli.ts";
import type { EngineClient } from "../src/serve/client.ts";
import { tempCtx } from "./engine-helpers.ts";

/** A ctx that behaves like a real (non --home) run but keeps every path in a temp folder. */
function realLikeCtx(apply = false): Ctx {
  return { ...tempCtx({ apply }), isolated: false };
}

/** reg.exe stub holding one Run value in memory. */
function fakeReg(initial: string | null = null): RegRunner & { calls: string[][]; value: string | null } {
  const reg = (async (regArgs: string[]) => {
    reg.calls.push(regArgs);
    if (regArgs[0] === "query") return reg.value === null ? { code: 1, stdout: "" } : { code: 0, stdout: `\r\n${RUN_KEY}\r\n    ${RUN_VALUE}    REG_SZ    ${reg.value}\r\n` };
    if (regArgs[0] === "add") reg.value = regArgs[regArgs.indexOf("/d") + 1];
    if (regArgs[0] === "delete") reg.value = null;
    return { code: 0, stdout: "" };
  }) as RegRunner & { calls: string[][]; value: string | null };
  reg.calls = [];
  reg.value = initial;
  return reg;
}

const commandArgs = (positionals: string[]) => ({ command: "autostart", positionals, flags: {} });

describe("sign-in start is on by default", () => {
  test("the first start registers the installed gbrain-dock.exe and records the default", async () => {
    const ctx = realLikeCtx();
    const reg = fakeReg();
    const result = await ensureDefaultAutostart(ctx, { reg, exeExists: () => true });
    expect(result).toEqual({ outcome: "applied", enabled: true });
    expect(reg.value).toBe(autostartValue(ctx));
    expect(readAutostartChoice(ctx)).toMatchObject({ enabled: true, by: "default" });
  });

  test("a recorded off is never undone by later starts", async () => {
    const ctx = realLikeCtx();
    const reg = fakeReg();
    await ensureDefaultAutostart(ctx, { reg, exeExists: () => true });
    await autostartCommand({ ...ctx, apply: true }, commandArgs(["off"]), { reg, exeExists: () => true });
    expect(reg.value).toBeNull();
    expect(readAutostartChoice(ctx)).toMatchObject({ enabled: false, by: "user" });
    const again = await ensureDefaultAutostart(ctx, { reg, exeExists: () => true });
    expect(again).toEqual({ outcome: "kept", enabled: false });
    expect(reg.value).toBeNull();
  });

  test("isolated runs, a missing installed exe and a failing reg.exe leave nothing recorded", async () => {
    const isolated = tempCtx();
    const reg = fakeReg();
    expect(await ensureDefaultAutostart(isolated, { reg, exeExists: () => true })).toMatchObject({ outcome: "skipped", reason: "isolated" });
    expect(reg.calls).toEqual([]);

    const notInstalled = realLikeCtx();
    expect(await ensureDefaultAutostart(notInstalled, { reg, exeExists: () => false })).toMatchObject({ outcome: "skipped", reason: "not_installed" });
    expect(existsSync(autostartChoicePath(notInstalled))).toBe(false);

    const failing = realLikeCtx();
    const brokenReg: RegRunner = async (regArgs) => (regArgs[0] === "add" ? { code: 5, stdout: "" } : { code: 1, stdout: "" });
    expect(await ensureDefaultAutostart(failing, { reg: brokenReg, exeExists: () => true })).toMatchObject({ outcome: "skipped", reason: "failed" });
    expect(existsSync(autostartChoicePath(failing))).toBe(false);
  });

  test("setAutostart from the web UI or tray records a user choice", async () => {
    const ctx = realLikeCtx();
    const reg = fakeReg();
    await setAutostart(ctx, false, reg);
    expect(JSON.parse(readFileSync(autostartChoicePath(ctx), "utf8"))).toMatchObject({ enabled: false, by: "user" });
    await setAutostart(ctx, true, reg);
    expect(reg.value).toBe(autostartValue(ctx));
    expect(readAutostartChoice(ctx)?.enabled).toBe(true);
  });

  test("the launcher applies the default and reports it", async () => {
    const ctx = realLikeCtx();
    const reg = fakeReg();
    const engine = { base: "http://127.0.0.1:0/api/v1", call: async () => ({ ok: true }) } as unknown as EngineClient;
    const result = await launchCommand(ctx, parseArgs([]), {
      connect: async () => engine,
      openUrl: () => {},
      spawnDetached: (): DetachedChild => ({ pid: 1, exited: new Promise(() => {}) }),
      reg,
      exeExists: () => true,
    });
    expect(result.code).toBe("opened");
    const autostart = (result.data as { autostart: { outcome: string; enabled: boolean; message: string } }).autostart;
    expect(autostart).toMatchObject({ outcome: "applied", enabled: true });
    expect(autostart.message).toContain("Start at sign-in: on");
    expect(autostart.message).toContain("gbrain-dock autostart off --apply");
    expect(reg.value).toBe(autostartValue(ctx));
  });
});
