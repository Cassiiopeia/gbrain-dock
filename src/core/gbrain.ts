// Runs the gbrain CLI as `bun <cli.ts>` (never the gbrain.exe shim: it leaves the real server running after exit).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { gbrainEnv, type Ctx } from "./context.ts";

export interface GbrainRun {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** Trailing JSON document of stdout, when there is one. */
  json: unknown;
  /** True when the timeout killed the child (optional so hand-written fakes stay valid; the real runner always sets it). */
  timedOut?: boolean;
}

export interface GbrainRunner {
  /** Absolute bun and cli.ts paths, or null when gbrain is not installed. */
  locate(): { bun: string; cli: string } | null;
  run(args: string[], opts?: { timeoutMs?: number; env?: Record<string, string>; stdin?: string }): Promise<GbrainRun>;
}

export function findBun(ctx: Ctx): string | null {
  const candidates = [
    ctx.config.paths.bun,
    ctx.env.BUN_INSTALL ? join(ctx.env.BUN_INSTALL, "bin", "bun.exe") : null,
    join(ctx.home, ".bun", "bin", "bun.exe"),
    Bun.which("bun", { PATH: ctx.env.PATH ?? ctx.env.Path ?? "" }),
    // Installed by gbrain-dock setup: the release bun, else gbrain-dock.exe linked as bun.exe (acts as bun with BUN_BE_BUN=1).
    join(ctx.installDir, "bun", "bun.exe"),
    join(ctx.installDir, "bun-embedded", "bun.exe"),
  ];
  for (const candidate of candidates) if (candidate && existsSync(candidate)) return candidate;
  return null;
}

export function findGbrainCli(ctx: Ctx): string | null {
  const candidates = [
    ctx.config.paths.gbrainCli,
    join(ctx.home, ".bun", "install", "global", "node_modules", "gbrain", "src", "cli.ts"),
    ctx.env.BUN_INSTALL ? join(ctx.env.BUN_INSTALL, "install", "global", "node_modules", "gbrain", "src", "cli.ts") : null,
  ];
  for (const candidate of candidates) if (candidate && existsSync(candidate)) return candidate;
  return null;
}

/** Decode the last complete JSON value in a text (gbrain prints a description line before its JSON). */
export function decodeTrailingJson(text: string): unknown {
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char !== "{" && char !== "[") continue;
    if (i > 0 && text[i - 1] !== "\n") continue;
    try {
      return JSON.parse(text.slice(i));
    } catch {
      // Not valid JSON from this line on: keep scanning for the next candidate.
    }
  }
  return null;
}

export function makeGbrainRunner(ctx: Ctx): GbrainRunner {
  const locate = () => {
    const bun = findBun(ctx);
    const cli = findGbrainCli(ctx);
    return bun && cli ? { bun, cli } : null;
  };
  return {
    locate,
    async run(args, opts = {}) {
      const where = locate();
      if (!where) return { exitCode: 127, stdout: "", stderr: "gbrain is not installed", json: null, timedOut: false };
      const child = Bun.spawn([where.bun, where.cli, ...args], {
        env: gbrainEnv(ctx, { BUN_BE_BUN: "1", ...(opts.env ?? {}) }),
        stdin: opts.stdin !== undefined ? new TextEncoder().encode(opts.stdin) : "ignore",
        stdout: "pipe",
        stderr: "pipe",
        windowsHide: true,
      });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, opts.timeoutMs ?? 120_000);
      const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
      const exitCode = await child.exited;
      clearTimeout(timer);
      return { exitCode, stdout, stderr, json: decodeTrailingJson(stdout), timedOut };
    },
  };
}
