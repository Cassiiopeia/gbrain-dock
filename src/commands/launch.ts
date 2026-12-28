// gbrain-dock with no command (how Explorer starts gbrain-dock.exe): open the management window, starting the supervisor first when
// none runs. The window is the WebView2 window of `gbrain-dock ui-window`, else an Edge app window, else the browser
// (src/ui/window/open.ts); the result's "window" says which one opened.
// The supervisor is started as `serve --tray` behind a windowless console host, detached, and this process exits
// once the UI answers. First run (no API key or no brain) opens the onboarding view.
// Each start also applies the sign-in default (on) once, unless a choice is already recorded (see core/autostart.ts).
// GBRAIN_DOCK_OPEN_URL_LOG=<file> appends the URL to that file instead of opening a window (for test runs).

import { existsSync } from "node:fs";
import { gbrainUpdateMarkerPath } from "../core/gbrain-update-marker.ts";
import { headlessCommand } from "../core/headless.ts";
import { offerLatestOnLaunch, type LaunchUpdateOutcome } from "../core/launch-update.ts";
import { ensureInstalled, type SelfInstallResult } from "../core/self-install.ts";
import { registerUninstallEntry } from "../core/uninstall-entry.ts";
import { VERSION } from "../version.ts";
import { compareSemver, isSemver } from "../core/semver.ts";
import { ensureDefaultAutostart, type DefaultAutostartResult, type RegRunner } from "../core/autostart.ts";
import { recordCurrentFacts } from "../uninstall/manifest.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { uiUrl as uiPageUrl } from "../core/endpoints.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine, type EngineClient } from "../serve/client.ts";
import { movePort, ownPorts, type PortAssignDeps } from "../serve/port-assign.ts";
import { findFreePort, isPortInUse } from "../serve/ports.ts";
import { spawnDetached as realSpawnDetached, type DetachedChild } from "../serve/detached.ts";
import { watchServeLock } from "../serve/instance-lock.ts";
import { readSupervisor, serverLogPath } from "../serve/runtime.ts";
import { openUiWindow, selfCommand, type OpenResult } from "../ui/window/open.ts";
import { m } from "../core/i18n.ts";
import { isSetUp } from "../onboarding/set-up-state.ts";

export { selfCommand };

export type { DetachedChild };

/** How long the serve that conhost started gets to take the lock before a direct start is tried. */
const CONHOST_START_MS = 5_000;

/** The longest a start is waited for while the serve puts a cut gbrain update back. */
const REPAIR_WAIT_MS = 10 * 60_000;

export interface LaunchDeps {
  connect?: (ctx: Ctx) => Promise<EngineClient | null>;
  portInUse?: (port: number) => Promise<boolean>;
  freePort?: (start: number, avoid: number[]) => Promise<number | null>;
  spawnDetached?: (cmd: string[]) => DetachedChild;
  /** Shows the UI (default: the management window with its fallbacks); may report how it opened. */
  openUrl?: (url: string) => unknown;
  /** Command that runs this gbrain-dock (gbrain-dock.exe, or bun + cli.ts from a checkout). */
  self?: string[];
  /** Puts a downloaded exe into the install folder (default: ensureInstalled; tests pass a stub). */
  install?: (ctx: Ctx) => SelfInstallResult;
  /** Asks to install the latest release before the launch (default: offerLatestOnLaunch; tests pass a stub). */
  offerUpdate?: (ctx: Ctx) => Promise<LaunchUpdateOutcome>;
  waitTimeoutMs?: number;
  /** How long a running older supervisor gets to stop before it is left running (default 20 s). */
  stopTimeoutMs?: number;
  pollMs?: number;
  /** reg.exe runner and installed-exe check for the sign-in default (tests pass stubs). */
  reg?: RegRunner;
  exeExists?: (path: string) => boolean;
  /** Liveness check for gbrain-dock's own run records and the harness context used after a port move (tests pass stubs). */
  isAlive?: (pid: number) => boolean;
  harnessCtx?: PortAssignDeps["harnessCtx"];
}

/** The detached supervisor command: `serve` (with --tray unless told otherwise) behind `conhost.exe --headless` on Windows. */
export function supervisorCommand(ctx: Pick<Ctx, "isolated" | "home" | "env">, self: string[], args: ParsedArgs, platform = process.platform, tray = true, viaConhost = true): string[] {
  const serve = [...self, "serve", ...(tray ? ["--tray"] : []), ...(ctx.isolated ? ["--home", ctx.home] : []), ...(typeof args.flags.port === "string" ? ["--port", args.flags.port] : [])];
  return viaConhost ? headlessCommand(ctx, serve, platform) : serve;
}

/** First run goes to the onboarding view: neither a ready local store nor a connected team store. */
export function needsOnboarding(ctx: Ctx): boolean {
  return !isSetUp(ctx);
}

export function uiUrl(uiPort: number, onboarding: boolean): string {
  return uiPageUrl(uiPort, onboarding ? "onboarding" : "");
}

/** The launch result's autostart part, with the line the installer and onboarding also show. */
export function autostartSummary(result: DefaultAutostartResult): DefaultAutostartResult & { message: string } {
  const message = result.enabled ? `${m("launch.01")}` : `${m("launch.02")}`;
  return { ...result, message };
}

/** Opens the UI and returns how, for the launch result (null when a test opener does not say). */
async function showUi(ctx: Ctx, deps: LaunchDeps, url: string): Promise<OpenResult | null> {
  const opened = deps.openUrl ? await deps.openUrl(url) : await openUiWindow(ctx, url, { self: deps.self });
  return opened && typeof opened === "object" && "mode" in opened ? (opened as OpenResult) : null;
}

/** Version of the running supervisor when it is older than this program, else null (unknown, equal or newer: leave it alone). */
async function olderRunningVersion(running: EngineClient): Promise<string | null> {
  try {
    const status = await running.call<{ version?: string }>("GET", "/status", undefined, 3000);
    const runningVersion = status.ok ? status.data?.version : undefined;
    const isOlder = typeof runningVersion === "string" && isSemver(runningVersion) && isSemver(VERSION) && compareSemver(runningVersion, VERSION) < 0;
    return isOlder ? runningVersion! : null;
  } catch {
    // A client that cannot say its version is not replaced
    return null;
  }
}

/** Stops the supervisor through its own engine API (token-checked: never a guessed PID), then waits until its web UI port is free. */
async function stopSupervisorAndWait(ctx: Ctx, running: EngineClient, deps: LaunchDeps): Promise<boolean> {
  const record = readSupervisor(ctx);
  const uiPort = record?.uiPort && Number.isInteger(record.uiPort) ? record.uiPort : ctx.config.uiPort;
  const stopped = await running.call("POST", "/serve/stop", {}, 5000).catch(() => null);
  if (!stopped?.ok) return false;
  const connect = deps.connect ?? ((c: Ctx) => connectEngine(c));
  const portInUse = deps.portInUse ?? ((port: number) => isPortInUse(port));
  const deadline = Date.now() + (deps.stopTimeoutMs ?? 20_000);
  while (Date.now() < deadline) {
    if (!(await connect(ctx)) && !(await portInUse(uiPort))) return true;
    await Bun.sleep(deps.pollMs ?? 250);
  }
  return false;
}

export async function launchCommand(ctx: Ctx, args: ParsedArgs, deps: LaunchDeps = {}): Promise<CommandResult> {
  // An exe downloaded from the release page is copied to the install folder first: the automatic update, the sign-in
  // start entry and the tray all work on that copy, and the supervisor is started from it.
  // A double-clicked exe that is older than the latest release first offers to install the latest one (once per launch).
  if (!deps.self && !deps.install) await (deps.offerUpdate ?? ((c: Ctx) => offerLatestOnLaunch(c)))(ctx);
  const installed = deps.self ? null : (deps.install ?? ensureInstalled)(ctx);
  if (installed?.exe) deps = { ...deps, self: [installed.exe] };
  // A newer exe replaced the installed one: Apps & features shows the new version now, not at the next serve start.
  if (installed?.action === "replaced") await registerUninstallEntry(ctx, VERSION);
  const installNote = installed && installed.action !== "skipped" ? { action: installed.action, note: installed.note } : null;
  const connect = deps.connect ?? ((c: Ctx) => connectEngine(c));
  const onboarding = needsOnboarding(ctx);
  const autostart = await ensureDefaultAutostart(ctx, { reg: deps.reg, exeExists: deps.exeExists });
  recordCurrentFacts(ctx);

  let running = await connect(ctx);
  // A running supervisor older than this exe is replaced; one that cannot be stopped keeps running and its window opens as before
  let replacedVersion: string | null = null;
  const olderVersion = running ? await olderRunningVersion(running) : null;
  if (running && olderVersion && (await stopSupervisorAndWait(ctx, running, deps))) {
    replacedVersion = olderVersion;
    running = null;
  }
  if (running) {
    const record = readSupervisor(ctx);
    const url = uiUrl(record?.uiPort && Number.isInteger(record.uiPort) ? record.uiPort : ctx.config.uiPort, onboarding);
    const window = await showUi(ctx, deps, url);
    return ok("launch", "opened", { url, window, started: false, supervisorPid: record?.pid ?? null, view: onboarding ? "onboarding" : "dashboard", autostart: autostartSummary(autostart), install: installNote });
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
  let triedDirect = false;
  const startSupervisor = (viaConhost: boolean): void => {
    exitCode = null;
    const child = (deps.spawnDetached ?? realSpawnDetached)(supervisorCommand(ctx, deps.self ?? selfCommand(), args, process.platform, true, viaConhost));
    void child.exited.then((code) => (exitCode = code));
  };
  if (!isOwnStarting) startSupervisor(true);
  const isServeHoldingLock = watchServeLock(ctx);
  let isStillStarting = false;
  const directStartAt = Date.now() + CONHOST_START_MS;
  const startedAt = Date.now();
  const waitMs = deps.waitTimeoutMs ?? 30_000;
  let deadline = startedAt + waitMs;
  while (Date.now() < deadline) {
    if (await connect(ctx)) {
      const record = readSupervisor(ctx);
      const url = uiUrl(record?.uiPort && Number.isInteger(record.uiPort) ? record.uiPort : uiPort, onboarding);
      const window = await showUi(ctx, deps, url);
      return ok("launch", "started", { url, window, started: !isOwnStarting, supervisorPid: record?.pid ?? null, view: onboarding ? "onboarding" : "dashboard", uiPortMoved: portMove, replacedVersion, autostart: autostartSummary(autostart), install: installNote }, { apply: true });
    }
    if (exitCode !== null) {
      // `conhost.exe --headless` returns at once: the serve it started is still booting, so its exit says nothing yet.
      // A serve that holds the lock is waited for, and no second one is started or counted as a failure.
      isStillStarting = await isServeHoldingLock();
      if (!isStillStarting) {
        if (triedDirect || isOwnStarting || process.platform !== "win32") break;
        // Some PCs end conhost without starting the app: then it is started directly, still without a window.
        if (exitCode !== 0 || Date.now() >= directStartAt) {
          triedDirect = true;
          startSupervisor(false);
        }
      }
    }
    // A gbrain update that was cut off is put back before the web UI opens: thousands of files, minutes on a slow disk.
    if (Date.now() < startedAt + REPAIR_WAIT_MS && existsSync(gbrainUpdateMarkerPath(ctx)) && (await isServeHoldingLock())) deadline = Date.now() + waitMs;
    await Bun.sleep(deps.pollMs ?? 250);
  }
  const why = exitCode !== null && !isStillStarting ? `gbrain-dock serve exited with code ${exitCode} before the web UI answered` : `the web UI did not answer on 127.0.0.1:${uiPort} within ${Math.round((deadline - startedAt) / 1000)}s`;
  throw new DockError("launch_failed", why, `run "gbrain-dock serve --tray" in a terminal to see the error; log: ${serverLogPath(ctx)}`);
}
