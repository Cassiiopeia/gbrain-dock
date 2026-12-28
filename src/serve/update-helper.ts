// The part of a self update that has to outlive the old supervisor: `gbrain-dock update-run`, started by the supervisor from
// gbrain-dock.old.exe (macOS: the previous app) after it swapped the files. It waits for the old gbrain-dock to exit, starts the new gbrain-dock exactly like the old one
// was started, and checks that the new engine answers with the target version. When it does not within the timeout the
// files are put back, the old gbrain-dock is started again and the result says why.

import { startAction } from "../core/action-log.ts";
import { rmSync } from "node:fs";
import { isAutostartEnabled, readAutostartChoice, setAutostart, type RegRunner } from "../core/autostart.ts";
import type { EngineStatus } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { engineApiUrl, uiUrl } from "../core/endpoints.ts";
import { errorMessage } from "../core/errors.ts";
import type { Why } from "../core/reason-codes.ts";
import { keepPreviousApp, removeMacStaging, swapMacApps } from "../core/mac-update.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { isHeadless } from "../core/headless.ts";
import { installLayout, swapBack, writeMarker } from "../core/update.ts";
import { openUiWindow } from "../ui/window/open.ts";
import { makeEngineClient } from "./client.ts";
import { spawnDetached, type DetachedChild } from "./detached.ts";
import { isPortInUse, type PortInUse } from "./ports.ts";
import { endIfExpected, isGbrainDockProcess, isGbrainHttpServer, realProcessOps, type ProcessOps } from "./proc.ts";
import { readServerPid, readSupervisor, readUiToken, RedactedLog, serverLogPath, serverPidPath, supervisorPath, uiTokenPath } from "./runtime.ts";
import { clearUpdatingFlag, updateJobPath, writeUpdateResult, writeUpdatingFlag, type UpdateJob, type UpdateOutcome, type UpdateResultRecord } from "./update-job.ts";

export interface EngineProbe {
  version: string;
  serverState: EngineStatus["server"]["state"];
}

export interface HelperDeps {
  proc?: ProcessOps;
  spawn?: (cmd: string[]) => DetachedChild;
  /** The new engine's /status, or null while nothing answers. */
  probe?: (ctx: Ctx, uiPort: number) => Promise<EngineProbe | null>;
  portInUse?: PortInUse;
  sleep?: (ms: number) => Promise<void>;
  reg?: RegRunner;
  openWindow?: (ctx: Ctx, url: string) => Promise<unknown>;
  pollMs?: number;
  /** Longest wait for the old supervisor's UI port to be released. */
  portFreeMs?: number;
  /** Require the gbrain server to be running (default: when it was running before the update). */
  requireServer?: boolean;
}

export async function probeEngine(ctx: Ctx, uiPort: number): Promise<EngineProbe | null> {
  const token = readUiToken(ctx);
  if (!token) return null;
  const port = readSupervisor(ctx)?.uiPort ?? uiPort;
  try {
    const response = await makeEngineClient(engineApiUrl(port), token).call<EngineStatus>("GET", "/status", undefined, 5000);
    return response.ok && response.data ? { version: response.data.version, serverState: response.data.server.state } : null;
  } catch {
    // Refused or timed out: the new gbrain-dock is not listening yet.
    return null;
  }
}

interface Attempt {
  ok: boolean;
  error: string | null;
  why?: Why;
  child: DetachedChild | null;
  version: string | null;
}

export async function runUpdateHelper(ctx: Ctx, job: UpdateJob, deps: HelperDeps = {}): Promise<UpdateResultRecord> {
  const proc = deps.proc ?? realProcessOps;
  const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms));
  const pollMs = deps.pollMs ?? 500;
  const layout = installLayout(ctx);
  const log = new RedactedLog(serverLogPath(ctx));
  const steps: string[] = [];
  const action = startAction(ctx, `app.${job.mode}`, { from: job.fromVersion, to: job.targetVersion }, { id: job.logId });
  const note = (message: string) => {
    action.note("helper", { message });
    steps.push(`${ctx.now().toISOString()} ${message}`);
    log.write("update", message);
  };
  const flag = (phase: string, message: string) => writeUpdatingFlag(ctx, { phase, message, target: job.targetVersion, startedAt: job.startedAt });
  const requireServer = deps.requireServer ?? job.serverWasRunning;

  async function waitGone(pid: number, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (proc.isAlive(pid) && Date.now() < deadline) await sleep(pollMs);
    return !proc.isAlive(pid);
  }

  /** Ends a gbrain-dock process after its command line proves it is one; anything else is left alone and logged. */
  async function endVerifiedDock(pid: number, label: string): Promise<void> {
    const verifiedEnd = await endIfExpected(proc, pid, isGbrainDockProcess, label);
    if (verifiedEnd.note) note(verifiedEnd.note);
  }

  /** Ends whatever a failed start left behind: the started process, its supervisor and the gbrain server of its run. */
  async function endNew(child: DetachedChild | null): Promise<void> {
    // Recorded PIDs can outlive their process (and be reused by another program): only a gbrain-dock command line is ended.
    if (child && child.pid > 0) await endVerifiedDock(child.pid, "a gbrain-dock process we started");
    const record = readSupervisor(ctx);
    if (record && record.pid !== job.oldPid) await endVerifiedDock(record.pid, "the gbrain-dock supervisor");
    const server = readServerPid(ctx);
    if (server && proc.isAlive(server.pid) && isGbrainHttpServer(await proc.commandLine(server.pid), server.port)) await proc.killTree(server.pid);
    for (const path of [supervisorPath(ctx), uiTokenPath(ctx), serverPidPath(ctx)]) rmSync(path, { force: true });
  }

  /** The relaunch command without its `conhost.exe --headless` prefix (for a PC where that console host ends at once). */
  const directRelaunch = (): string[] | null => (/conhost\.exe$/i.test(job.relaunch[0] ?? "") && job.relaunch[1] === "--headless" ? job.relaunch.slice(2) : null);

  async function startAndVerify(expected: string): Promise<Attempt> {
    let child = (deps.spawn ?? spawnDetached)(job.relaunch);
    let exitCode: number | null = null;
    let triedDirect = false;
    void child.exited.then((code) => (exitCode = code));
    const deadline = Date.now() + job.startTimeoutMs;
    let seen = "no answer from the engine API";
    while (Date.now() < deadline) {
      const probe = await (deps.probe ?? probeEngine)(ctx, job.uiPort);
      if (probe) {
        if (probe.version !== expected) return { ok: false, error: `the engine reports version ${probe.version}, expected ${expected}`, why: { code: "helperWrongVersion", values: { version: probe.version, expected } }, child, version: probe.version };
        if (requireServer && probe.serverState === "failed") return { ok: false, error: "the gbrain server of the new gbrain-dock failed to start", why: { code: "helperServerFailed" }, child, version: probe.version };
        if (!requireServer || probe.serverState === "running") return { ok: true, error: null, child, version: probe.version };
        seen = `engine answers ${probe.version}, gbrain server is ${probe.serverState}`;
      } else if (exitCode !== null) {
        const direct = directRelaunch();
        if (!direct || triedDirect) return { ok: false, error: `the new gbrain-dock exited with code ${exitCode} before its engine answered`, why: { code: "helperExited", values: { exitCode } }, child, version: null };
        // The hidden console host ended without starting gbrain-dock: start gbrain-dock itself, still without a window.
        triedDirect = true;
        note(`console host ended with code ${exitCode} before the engine answered; starting gbrain-dock directly`);
        exitCode = null;
        child = (deps.spawn ?? spawnDetached)(direct);
        void child.exited.then((code) => (exitCode = code));
      }
      await sleep(pollMs);
    }
    return { ok: false, error: `no healthy gbrain-dock ${expected} within ${Math.round(job.startTimeoutMs / 1000)}s (${seen})`, why: { code: "helperNoEngine", values: { expected, seconds: Math.round(job.startTimeoutMs / 1000) } }, child, version: null };
  }

  async function checkAutostart(): Promise<void> {
    if (ctx.isolated || job.macApp) return;
    try {
      const choice = readAutostartChoice(ctx);
      if (choice?.enabled !== true) return;
      if (await isAutostartEnabled(ctx, deps.reg)) {
        note(`sign-in start entry points at ${layout.exe}`);
        return;
      }
      await setAutostart(ctx, true, deps.reg, choice.by);
      note(`sign-in start entry was missing or pointed elsewhere; registered for ${layout.exe}`);
    } catch (error) {
      // The next launch applies the sign-in default again; the update itself is done.
      note(`sign-in start entry not checked: ${errorMessage(error)}`);
    }
  }

  async function finish(outcome: UpdateOutcome, runningVersion: string | null, error: string | null, errorWhy?: Why): Promise<UpdateResultRecord> {
    note(`update ${outcome}${error ? `: ${error}` : ""}`);
    const result: UpdateResultRecord = { outcome, mode: job.mode, fromVersion: job.fromVersion, targetVersion: job.targetVersion, runningVersion, startedAt: job.startedAt, finishedAt: ctx.now().toISOString(), error, ...(errorWhy ? { errorWhy } : {}), steps };
    if (runningVersion) await checkAutostart();
    writeUpdateResult(ctx, result);
    if (outcome === "updated") action.done({ running: runningVersion });
    else action.fail(error, { outcome, running: runningVersion });
    // Only once a version answers: a good update keeps the replaced app for "go back"; otherwise the staging folder just goes.
    let leftover: string | null = null;
    if (runningVersion && job.macApp) {
      leftover = outcome === "updated" && job.mode === "update" ? keepPreviousApp(job.macApp.appPath, job.macApp.previousPath) : removeMacStaging(job.macApp.appPath);
    }
    if (leftover) note(`previous app not tidied: ${leftover}`);
    rmSync(updateJobPath(ctx), { force: true });
    if (job.reopenWindow && runningVersion && !isHeadless(ctx)) {
      const url = uiUrl(readSupervisor(ctx)?.uiPort ?? job.uiPort);
      const open = deps.openWindow ?? ((c: Ctx, target: string) => openUiWindow(c, target, { self: [layout.exe], log: note }));
      try {
        await open(ctx, url);
      } catch (e) {
        // The window is a courtesy; the tray item opens it again.
        note(`management window not reopened: ${errorMessage(e)}`);
      }
    }
    clearUpdatingFlag(ctx);
    return { ...result };
  }

  try {
    flag("stopping", m("update.step.stopping", { product: DISPLAY_NAME }));
    note(`waiting for gbrain-dock pid ${job.oldPid} (${job.fromVersion}) to exit`);
    if (!(await waitGone(job.oldPid, job.stopTimeoutMs))) {
      note(`gbrain-dock pid ${job.oldPid} did not exit in time; ending its process tree`);
      await endVerifiedDock(job.oldPid, "the old gbrain-dock");
    }
    const inUse = deps.portInUse ?? ((port: number) => isPortInUse(port));
    const portDeadline = Date.now() + (deps.portFreeMs ?? 30_000);
    while ((await inUse(job.uiPort)) && Date.now() < portDeadline) await sleep(pollMs);

    flag("starting", m("update.step.starting", { version: job.targetVersion }));
    action.step("starting");
    note(`starting ${job.relaunch.join(" ")}`);
    const first = await startAndVerify(job.targetVersion);
    if (first.ok) {
      note(`gbrain-dock ${first.version} answers on the engine API`);
      return await finish("updated", first.version, null);
    }
    note(`new gbrain-dock not healthy: ${first.error}`);

    flag("rolling_back", m("update.step.rollingBack"));
    action.step("rolling_back");
    await endNew(first.child);
    try {
      if (job.macApp) swapMacApps(job.macApp.appPath, job.macApp.previousPath);
      else swapBack(layout, job.mode === "rollback");
      if (job.markerBefore) writeMarker(layout, job.markerBefore);
    } catch (e) {
      return await finish("failed", null, `${first.error}; the files could not be put back: ${errorMessage(e)}`);
    }
    note(`files restored; starting ${job.fromVersion} again`);
    const second = await startAndVerify(job.fromVersion);
    if (second.ok) return await finish("rolled_back", second.version, first.error, first.why);
    await endNew(second.child);
    return await finish("failed", null, `${first.error}; the previous gbrain-dock did not start either: ${second.error}`);
  } catch (e) {
    // Anything unexpected is still recorded, so the next supervisor and the CLI can tell the user what happened.
    return await finish("failed", null, errorMessage(e));
  }
}
