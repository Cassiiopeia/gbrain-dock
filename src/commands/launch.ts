// gbrain-dock with no command (how Explorer starts gbrain-dock.exe): open the management window, starting the supervisor first when
// none runs. The window is the WebView2 window of `gbrain-dock ui-window`, else an Edge app window, else the browser
// (src/ui/window/open.ts); the result's "window" says which one opened.
// The supervisor is started as `serve --tray` behind a windowless console host, detached, and this process exits
// once the UI answers. First run (no API key or no brain) opens the onboarding view.
// Each start also applies the sign-in default (on) once, unless a choice is already recorded (see core/autostart.ts).
// GBRAIN_DOCK_OPEN_URL_LOG=<file> appends the URL to that file instead of opening a window (for test runs).

import { spawn } from "node:child_process";
import { win32 } from "node:path";
import { selfInstall } from "../core/self-install.ts";
import { ensureDefaultAutostart, type DefaultAutostartResult, type RegRunner } from "../core/autostart.ts";
import { inspectBrain } from "../core/brain.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { uiUrl as uiPageUrl } from "../core/endpoints.ts";
import { llmReady } from "../core/llm.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { movePort, ownPorts, type PortAssignDeps } from "../serve/port-assign.ts";
import { findFreePort, isPortInUse } from "../serve/ports.ts";
import { readSupervisor, serverLogPath } from "../serve/runtime.ts";
import { openUiWindow, selfCommand, type OpenResult } from "../ui/window/open.ts";

export { selfCommand };

export interface DetachedChild {
  pid: number;
  /** Settles when the started process exits (it normally outlives the launcher). */
  exited: Promise<number>;
}

export interface LaunchDeps {
  connect?: (ctx: Ctx) => Promise<EngineClient | null>;
  portInUse?: (port: number) => Promise<boolean>;
  freePort?: (start: number, avoid: number[]) => Promise<number | null>;
  spawnDetached?: (cmd: string[]) => DetachedChild;
  /** Shows the UI (default: the management window with its fallbacks); may report how it opened. */
  openUrl?: (url: string) => unknown;
  /** Command that runs this gbrain-dock (gbrain-dock.exe, or bun + cli.ts from a checkout). */
  self?: string[];
  waitTimeoutMs?: number;
  pollMs?: number;
  /** reg.exe runner and installed-exe check for the sign-in default (tests pass stubs). */
  reg?: RegRunner;
  exeExists?: (path: string) => boolean;
  /** Liveness check for gbrain-dock's own run records and the harness context used after a port move (tests pass stubs). */
  isAlive?: (pid: number) => boolean;
  harnessCtx?: PortAssignDeps["harnessCtx"];
}

/** The detached supervisor command: `serve --tray` behind `conhost.exe --headless` on Windows, so no window opens. */
export function supervisorCommand(ctx: Pick<Ctx, "isolated" | "home" | "env">, self: string[], args: ParsedArgs, platform = process.platform): string[] {
  const serve = [...self, "serve", "--tray", ...(ctx.isolated ? ["--home", ctx.home] : []), ...(typeof args.flags.port === "string" ? ["--port", args.flags.port] : [])];
  if (platform !== "win32") return serve;
  const systemRoot = ctx.env.SystemRoot || ctx.env.SYSTEMROOT || "C:\\Windows";
  return [win32.join(systemRoot, "System32", "conhost.exe"), "--headless", ...serve];
}

/** First run goes to the onboarding view: no API key stored, or no brain yet. */
export function needsOnboarding(ctx: Ctx): boolean {
  return !llmReady(ctx) || !inspectBrain(ctx).initialized;
}

export function uiUrl(uiPort: number, onboarding: boolean): string {
  return uiPageUrl(uiPort, onboarding ? "onboarding" : "");
}

/** The launch result's autostart part, with the line the installer and onboarding also show. */
export function autostartSummary(result: DefaultAutostartResult): DefaultAutostartResult & { message: string } {
  const message = result.enabled ? `로그인 시 자동 시작: 켜짐 (끄려면 gbrain-dock autostart off --apply, 관리 화면 설정 또는 트레이 메뉴)` : `로그인 시 자동 시작: 꺼짐 (켜려면 gbrain-dock autostart on --apply)`;
  return { ...result, message };
}

const realSpawnDetached = (cmd: string[]): DetachedChild => {
  const child = spawn(cmd[0], cmd.slice(1), { detached: true, stdio: "ignore", windowsHide: true });
  const exited = new Promise<number>((resolve) => {
    child.once("exit", (code) => resolve(code ?? -1));
    child.once("error", () => resolve(-1));
  });
  child.unref();
  return { pid: child.pid ?? -1, exited };
};

/** Opens the UI and returns how, for the launch result (null when a test opener does not say). */
async function showUi(ctx: Ctx, deps: LaunchDeps, url: string): Promise<OpenResult | null> {
  const opened = deps.openUrl ? await deps.openUrl(url) : await openUiWindow(ctx, url, { self: deps.self });
  return opened && typeof opened === "object" && "mode" in opened ? (opened as OpenResult) : null;
}

export async function launchCommand(ctx: Ctx, args: ParsedArgs, deps: LaunchDeps = {}): Promise<CommandResult> {
  // A downloaded exe started from anywhere installs itself first and hands over to the installed copy.
  if (!deps.self && !deps.connect) {
    const installed = await selfInstall(ctx);
    if (installed.outcome !== "skipped" && installed.exe.toLowerCase() !== process.execPath.toLowerCase()) {
      const child = (deps.spawnDetached ?? realSpawnDetached)([installed.exe, ...process.argv.slice(2)]);
      return ok("launch", installed.outcome === "installed" ? "installed" : "handed_over", { installedTo: installed.exe, handedOverPid: child.pid }, { apply: true });
    }
  }
  const connect = deps.connect ?? ((c: Ctx) => connectEngine(c));
  const onboarding = needsOnboarding(ctx);
  const autostart = await ensureDefaultAutostart(ctx, { reg: deps.reg, exeExists: deps.exeExists });

  const running = await connect(ctx);
  if (running) {
    const record = readSupervisor(ctx);
    const url = uiUrl(record?.uiPort && Number.isInteger(record.uiPort) ? record.uiPort : ctx.config.uiPort, onboarding);
    const window = await showUi(ctx, deps, url);
    return ok("launch", "opened", { url, window, started: false, supervisorPid: record?.pid ?? null, view: onboarding ? "onboarding" : "dashboard", autostart: autostartSummary(autostart) });
  }

  let uiPort = ctx.config.uiPort;
  let portMove: { from: number; to: number } | null = null;
  let isOwnStarting = false;
  const portInUse = deps.portInUse ?? ((port: number) => isPortInUse(port));
  if (await portInUse(uiPort)) {
    // Our own supervisor still starting holds it: wait for that one. Any other program keeps it and gbrain-dock moves.
    isOwnStarting = ownPorts(ctx, deps.isAlive).includes(uiPort);
    if (!isOwnStarting) {
      const moved = await movePort(ctx, "uiPort", { inUse: portInUse, freePort: deps.freePort, isAlive: deps.isAlive, harnessCtx: deps.harnessCtx });
      if (!moved) {
        const suggested = await (deps.freePort ?? findFreePort)(uiPort + 1, [ctx.config.port]);
        throw new DockError(
          "ui_port_in_use",
          `port ${uiPort} (web UI) is used by another program, not by gbrain-dock for this user, and no free port was found to move to; gbrain-dock leaves that program running${suggested ? `. Port ${suggested} is free` : ""}`,
          `gbrain-dock config --set uiPort=${suggested ?? "<free port>"} --apply, then start gbrain-dock again`,
        );
      }
      portMove = { from: moved.change.from, to: moved.change.to };
      uiPort = moved.change.to;
    }
  }

  let exitCode: number | null = null;
  if (!isOwnStarting) {
    const child = (deps.spawnDetached ?? realSpawnDetached)(supervisorCommand(ctx, deps.self ?? selfCommand(), args));
    void child.exited.then((code) => (exitCode = code));
  }
  const deadline = Date.now() + (deps.waitTimeoutMs ?? 30_000);
  while (Date.now() < deadline) {
    if (await connect(ctx)) {
      const record = readSupervisor(ctx);
      const url = uiUrl(record?.uiPort && Number.isInteger(record.uiPort) ? record.uiPort : uiPort, onboarding);
      const window = await showUi(ctx, deps, url);
      return ok("launch", "started", { url, window, started: !isOwnStarting, supervisorPid: record?.pid ?? null, view: onboarding ? "onboarding" : "dashboard", uiPortMoved: portMove, autostart: autostartSummary(autostart) }, { apply: true });
    }
    if (exitCode !== null) break;
    await Bun.sleep(deps.pollMs ?? 250);
  }
  const why = exitCode !== null ? `gbrain-dock serve exited with code ${exitCode} before the web UI answered` : `the web UI did not answer on 127.0.0.1:${uiPort} within ${Math.round((deps.waitTimeoutMs ?? 30_000) / 1000)}s`;
  throw new DockError("launch_failed", why, `run "gbrain-dock serve --tray" in a terminal to see the error; log: ${serverLogPath(ctx)}`);
}
