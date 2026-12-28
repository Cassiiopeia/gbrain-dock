// Runs the gbrain CLI as `bun <cli.ts>` (never the gbrain.exe shim: it leaves the real server running after exit).

import { forgetGbrainRun, recordGbrainRun } from "./gbrain-runs.ts";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { gbrainEnv, type Ctx } from "./context.ts";
import { lowerPriority } from "./process-priority.ts";
import { hostPlatform, type Platform } from "./platform.ts";
import { spawnHidden } from "./hidden-process.ts";
import { isAddressHeld } from "./database-address.ts";
import { m } from "./i18n.ts";

export interface GbrainRun {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** Trailing JSON document of stdout, when there is one. */
  json: unknown;
  /** True when the timeout killed the child (optional so hand-written fakes stay valid; the real runner always sets it). */
  timedOut?: boolean;
  /** True when the idle limit killed the child (no output for that long), as opposed to the total limit. */
  stalled?: boolean;
  /** True when the caller's abort signal killed the child (the user stopped the run). */
  cancelled?: boolean;
}

export interface GbrainRunner {
  /** Absolute bun and cli.ts paths, or null when gbrain is not installed. */
  locate(): { bun: string; cli: string } | null;
  run(args: string[], opts?: { timeoutMs?: number; env?: Record<string, string>; stdin?: string; onChunk?: (text: string) => void; idleTimeoutMs?: number; signal?: AbortSignal; /** Run this script with gbrain's environment instead of its cli */ script?: string }): Promise<GbrainRun>;
}

/**
 * The bun on PATH. npm installs it on Windows as bun.cmd, which refuses arguments holding quotes (gbrain gets JSON
 * that way): the exe behind that shim is used, and a shim without one is passed over.
 */
function bunOnPath(env: Ctx["env"]): string | null {
  const found = Bun.which("bun", { PATH: env.PATH ?? env.Path ?? "" });
  return found && /\.(cmd|bat)$/i.test(found) ? join(dirname(found), "node_modules", "bun", "bin", "bun.exe") : found;
}

export function findBun(ctx: Ctx, platform: Platform = hostPlatform, exists: (path: string) => boolean = existsSync): string | null {
  const { join: joinPath } = platform.path;
  const candidates = [
    ctx.config.paths.bun,
    ...platform.bunCandidates(ctx),
    bunOnPath(ctx.env),
    // Installed by gbrain-dock setup: the release bun, else the app binary linked as bun (acts as bun with BUN_BE_BUN=1).
    joinPath(ctx.installDir, "bun", platform.bunExe),
    joinPath(ctx.installDir, "bun-embedded", platform.bunExe),
  ];
  for (const candidate of candidates) {
    if (!candidate || !exists(candidate)) continue;
    // npm's bun.cmd cannot be handed arguments with quotes (the JSON of `gbrain call`); the bun.exe it starts can
    if (!/\.cmd$/i.test(candidate)) return candidate;
    const exe = joinPath(platform.path.dirname(candidate), "node_modules", "bun", "bin", platform.bunExe);
    return exists(exe) ? exe : candidate;
  }
  return null;
}

/** gbrain's cli.ts as a path in text (a wrapper script that runs `bun <clone>/src/cli.ts "$@"`). */
const CLI_PATH_IN_TEXT = /(?:^|[\s"'=])((?:[A-Za-z]:)?[^\s"'$=]*[\\/]src[\\/]cli\.ts)(?=$|[\s"'])/m;
/** The same in quotes, where the path may hold spaces (`"C:\Users\Jane Doe\gbrain\src\cli.ts"`). */
const QUOTED_CLI_PATH = /(["'])((?:[A-Za-z]:|[\\/.%])[^"'\r\n$]*[\\/]src[\\/]cli\.ts)\1/;
/** A wrapper script is small; anything bigger is a binary, not text to search. */
const WRAPPER_SCRIPT_MAX_BYTES = 8192;

/** The `gbrain` command on PATH (null when none, or in an isolated run: the real PATH is not part of a test home). */
export function findGbrainOnPath(ctx: Pick<Ctx, "env" | "isolated">): string | null {
  if (ctx.isolated) return null;
  return Bun.which("gbrain", { PATH: ctx.env.PATH ?? ctx.env.Path ?? "" });
}

/** The cli.ts path a wrapper script (a shell script, or a .cmd shim on Windows) names in its text; null when it names none. */
export function cliPathNamedIn(scriptText: string): string | null {
  return QUOTED_CLI_PATH.exec(scriptText)?.[2] ?? CLI_PATH_IN_TEXT.exec(scriptText)?.[1] ?? null;
}

/** The script bun's own shim (`gbrain.exe` with `gbrain.bunx` beside it) starts: the .bunx file begins with that path, in UTF-16,
 *  relative to the folder above the shim's, and closed by a quote. Null when there is no such file. */
function bunShimTarget(command: string): string | null {
  const shim = command.replace(/\.exe$/i, ".bunx");
  if (shim === command || !existsSync(shim)) return null;
  const [path, rest] = readFileSync(shim).toString("utf16le").split('"', 2);
  return path && rest !== undefined ? resolve(dirname(command), "..", path) : null;
}

/** The cli.ts a `gbrain` command on PATH runs: the target of a link to it, of bun's shim, or the one a wrapper script names; null when unknown. */
export function findGbrainCliOnPath(ctx: Pick<Ctx, "env" | "isolated">): string | null {
  const command = findGbrainOnPath(ctx);
  if (!command) return null;
  try {
    const real = realpathSync(command);
    if (basename(real) === "cli.ts") return real;
    const shimmed = bunShimTarget(real);
    if (shimmed && basename(shimmed) === "cli.ts" && existsSync(shimmed)) return shimmed;
    if (statSync(real).size > WRAPPER_SCRIPT_MAX_BYTES) return null;
    // A .cmd may name it from its own folder (%~dp0) or by a variable such as %USERPROFILE%
    const named = cliPathNamedIn(readFileSync(real, "utf8"))?.replace(/%~dp0/gi, `${dirname(real)}/`).replace(/%(\w+)%/g, (text, name: string) => ctx.env[name] ?? text);
    return named && existsSync(named) ? resolve(named) : null;
  } catch {
    // An unreadable or dangling command is not a gbrain gbrain-dock can run.
    return null;
  }
}

export function findGbrainCli(ctx: Ctx): string | null {
  const candidates = [
    ctx.config.paths.gbrainCli,
    join(ctx.home, ".bun", "install", "global", "node_modules", "gbrain", "src", "cli.ts"),
    ctx.env.BUN_INSTALL ? join(ctx.env.BUN_INSTALL, "install", "global", "node_modules", "gbrain", "src", "cli.ts") : null,
  ];
  for (const candidate of candidates) if (candidate && existsSync(candidate)) return candidate;
  // gbrain installed another way (git clone linked onto PATH, a wrapper script): use it, never install a second copy.
  return findGbrainCliOnPath(ctx);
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

/** Reads a stream to the end; each decoded chunk also goes to onChunk so a caller can follow progress while the child runs. */
async function readText(stream: ReadableStream<Uint8Array>, onChunk?: (text: string) => void): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of stream) {
    const piece = decoder.decode(chunk, { stream: true });
    text += piece;
    onChunk?.(piece);
  }
  return text + decoder.decode();
}

const HELD_COMMANDS = new Set(["--version", "version"]);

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
      // While the person has not answered about a database variable, only the version is asked: opening a brain can change it
      if (isAddressHeld(ctx) && (opts.script || !HELD_COMMANDS.has(args[0] ?? ""))) return { exitCode: 1, stdout: "", stderr: m("shown.server.addressHeld"), json: null, timedOut: false };
      const child = spawnHidden([where.bun, opts.script ?? where.cli, ...args], {
        env: gbrainEnv(ctx, { BUN_BE_BUN: "1", ...(opts.env ?? {}) }),
        stdin: opts.stdin !== undefined ? new TextEncoder().encode(opts.stdin) : "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      // Import, embed and the like run below the user's programs; the gbrain HTTP server is not started here and keeps its priority.
      lowerPriority(child.pid);
      recordGbrainRun(ctx, child.pid, where.cli);
      let timedOut = false;
      let stalled = false;
      let cancelled = false;
      const stop = () => {
        cancelled = true;
        child.kill();
      };
      if (opts.signal?.aborted) stop();
      else opts.signal?.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, opts.timeoutMs ?? 120_000);
      // The idle limit restarts at every output; a job that keeps reporting progress may run up to the total limit.
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const armIdle = () => {
        if (!opts.idleTimeoutMs) return;
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          timedOut = true;
          stalled = true;
          child.kill();
        }, opts.idleTimeoutMs);
      };
      armIdle();
      const onChunk = (text: string) => {
        armIdle();
        opts.onChunk?.(text);
      };
      const [stdout, stderr] = await Promise.all([readText(child.stdout, onChunk), readText(child.stderr, onChunk)]);
      const exitCode = await child.exited;
      forgetGbrainRun(ctx, child.pid);
      clearTimeout(timer);
      clearTimeout(idleTimer);
      opts.signal?.removeEventListener("abort", stop);
      return { exitCode, stdout, stderr, json: decodeTrailingJson(stdout), timedOut, stalled, cancelled };
    },
  };
}
