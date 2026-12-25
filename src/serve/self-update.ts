// Self update inside `gbrain-dock serve`: download and verify the release, wait until the maintenance queue is idle, swap
// gbrain-dock.exe (previous kept as gbrain-dock.old.exe), start the update helper from gbrain-dock.old.exe and stop this whole gbrain-dock. The helper
// (update-helper.ts) starts the new version, checks it and rolls back when it is not healthy.
// The steps before the swap leave everything running when they fail; the swap is undone if the helper cannot start.
// macOS: the app bundles trade places (core/mac-update.ts), downloaded or kept ("go back"); the replaced one hosts the helper.

import { startAction, withLogId, type Action } from "../core/action-log.ts";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { UpdateTrust } from "../core/feed.ts";
import { assertKeptApp, macPreviousApp, removeMacStaging, replaceableMacApp, stageMacApp, swapMacApps, type MacApp } from "../core/mac-update.ts";
import { DockError, ok, type CommandResult, type QueueSnapshot } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";
import { hostPlatform, type Platform } from "../core/platform.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { isCompiledDock } from "../core/runtime-install.ts";
import { isSameFile } from "../core/same-file.ts";
import { SingleFlight } from "../core/single-flight.ts";
import { applyUpdate, assertDownloaded, assertPlainFiles, downloadRelease, installLayout, planUpdate, queueState, readMarker, rollbackMarker, swapBack, swapIn, updateMarker, writeMarker, type Layout, type UpdatePlan } from "../core/update.ts";
import { readWindowRecord } from "../ui/window/state.ts";
import type { AutoUpdateView } from "./auto-update.ts";
import { spawnDetached } from "./detached.ts";
import { realProcessOps, type ProcessOps } from "./proc.ts";
import { clearStaleUpdateState, clearUpdatingFlag, hasUpdateJob, isUpdateStateStale, readUpdateResult, readUpdatingFlag, updateJobPath, writeUpdateJob, writeUpdatingFlag, type UpdateJob, type UpdateMode, type UpdateResultRecord } from "./update-job.ts";
import { indicatorText, showUpdateIndicator } from "./update-indicator.ts";

export type SelfUpdatePhase = "idle" | "downloading" | "waiting_queue" | "swapping" | "stopping" | "restarting" | "failed";

export interface SelfUpdateView {
  phase: SelfUpdatePhase;
  mode: UpdateMode | null;
  target: string | null;
  /** Text for the web UI banner and the progress window. */
  message: string | null;
  error: string | null;
  startedAt: string | null;
  /** How the previous update ended (written by the helper). */
  last: UpdateResultRecord | null;
  /** The automatic check (next check time, available version, held-back release); null when this serve has none. */
  auto: AutoUpdateView | null;
}

/** The update progress without the automatic-check part. */
export type SelfUpdateProgress = Omit<SelfUpdateView, "auto">;

export interface SelfUpdateDeps {
  /** Stops the whole supervisor (server, Ollama it started, tray, engine API). */
  stop: (reason: string) => Promise<void>;
  /** Command line that starts the new supervisor like this one was started (called after the swap, with gbrain-dock.exe's path). */
  relaunch: (ctx: Ctx, exe: string) => string[];
  /** Starts the helper (default: detached, behind a windowless console host). */
  spawnHelper?: (cmd: string[]) => void;
  showIndicator?: (ctx: Ctx, text: string) => boolean;
  proc?: ProcessOps;
  /** State of the gbrain server now (recorded in the job: a server that ran must run again after the update). */
  serverState?: () => string;
  /** The automatic check's state for GET /update/progress. */
  autoView?: () => AutoUpdateView;
  /** The binary this process runs from; defaults to process.execPath. */
  runningExe?: string;
  /** Platform description (tests pass platformFor("darwin")); defaults to the host. */
  platform?: Platform;
  pollMs?: number;
  queueWaitMs?: number;
  stopTimeoutMs?: number;
  startTimeoutMs?: number;
  trust?: UpdateTrust;
}

export interface StartOptions {
  rollback?: boolean;
  /** The automatic check started it: nothing pops up (no progress indicator) and the management window is not opened again afterwards. */
  background?: boolean;
}

const QUEUE_WAIT_MS = 30 * 60_000;
const STOP_TIMEOUT_MS = 15 * 60_000;
const START_TIMEOUT_MS = 180_000;

interface Active {
  phase: SelfUpdatePhase;
  mode: UpdateMode;
  target: string;
  message: string;
  error: string | null;
  startedAt: string;
}

const inProgress = () => new DockError("already_running", "an gbrain-dock update is already in progress", "wait for it to finish; progress: gbrain-dock serve --status or the web UI");

export class SelfUpdater {
  private active: Active | null = null;
  private record: Action | null = null;
  private failed: Active | null = null;
  /** Covers the planning before `active` is set, so a click and the automatic check cannot both start an update. */
  private readonly starting = new SingleFlight();

  constructor(
    private readonly ctx: Ctx,
    private readonly queue: { snapshot(): QueueSnapshot },
    private readonly deps: SelfUpdateDeps,
  ) {}

  snapshot(): SelfUpdateView {
    return { ...this.progress(), auto: this.deps.autoView?.() ?? null };
  }

  progress(): SelfUpdateProgress {
    const { ctx } = this;
    const last = readUpdateResult(ctx);
    const current = this.active ?? this.failed;
    if (current) return { phase: current.phase, mode: current.mode, target: current.target, message: current.message, error: current.error, startedAt: current.startedAt, last };
    // A new supervisor that was started by the helper sees the flag until the helper has verified it.
    const flag = readUpdatingFlag(ctx);
    if (flag && !isUpdateStateStale(ctx)) return { phase: "restarting", mode: null, target: flag.target, message: flag.message, error: null, startedAt: flag.startedAt, last };
    return { phase: "idle", mode: null, target: null, message: null, error: null, startedAt: null, last };
  }

  /**
   * Checks the plan and starts the update in the background; the answer says "updating" (or why nothing happens).
   * `ctx` is a fresh view of config.json (update.source), apply on.
   */
  start(ctx: Ctx, opts: StartOptions = {}): Promise<CommandResult> {
    return this.starting.run(() => this.begin(ctx, opts), inProgress);
  }

  private async begin(ctx: Ctx, opts: StartOptions): Promise<CommandResult> {
    if (this.active || ((hasUpdateJob(this.ctx) || readUpdatingFlag(this.ctx)) && !clearStaleUpdateState(this.ctx))) throw inProgress();
    const mode: UpdateMode = opts.rollback ? "rollback" : "update";
    const plan = await planUpdate(ctx, { rollback: opts.rollback, trust: this.deps.trust, queue: async () => this.queue.snapshot(), by: "gbrain-dock serve", platform: this.deps.platform, runningExe: this.deps.runningExe });
    const platform = this.deps.platform ?? hostPlatform;
    const running = this.deps.runningExe ?? process.execPath;
    if (opts.rollback && plan.action === "no_previous") {
      const missing = platform.isMac ? (platform.appBundle(running) ? macPreviousApp(platform.appBundle(running)!) : "a previous app") : join(plan.installDir, "gbrain-dock.old.exe");
      throw new DockError("no_previous_version", `${missing} does not exist; nothing to roll back to`);
    }
    if (!opts.rollback && plan.action === "up_to_date") return ok("update", "up_to_date", { ...plan, applied: false, installedVersion: plan.current });
    // No in-place replacement here (macOS): nothing is started; the caller shows where to download the new version.
    if (!opts.rollback && plan.action === "update" && !plan.selfUpdate.supported) return ok("update", "manual", { ...plan, applied: false, installedVersion: null }, { next: `download ${plan.selfUpdate.manualUrl}` });
    if (!opts.rollback && plan.action === "downgrade_refused") {
      throw new DockError("downgrade_refused", `latest.json offers ${plan.latest!.version}, older than the running ${plan.current}; not downgrading`, "use gbrain-dock update --rollback --apply to go back one version");
    }
    const macApp = platform.isMac ? await replaceableMacApp(running) : null;
    if (macApp) {
      const version = opts.rollback ? plan.previous.version! : plan.latest!.version;
      this.failed = null;
      this.active = { phase: "downloading", mode, target: version, message: m("update.step.downloading", { version }), error: null, startedAt: ctx.now().toISOString() };
      this.startRecord(ctx, mode, plan.current, version);
      void this.runMac(ctx, plan, macApp, mode, version).catch((e) => this.fail(e));
      return ok("update", "updating", this.snapshot(), { apply: true, next: "gbrain-dock serve stops and the new app starts by itself; progress: GET /update/progress" });
    }
    if (!isSameFile(running, installLayout(ctx).exe)) {
      if (opts.rollback || !isCompiledDock(running)) {
        // A checkout or dist build (or a rollback): only the installed copy is replaced, nothing is restarted.
        const result = await applyUpdate(ctx, { rollback: opts.rollback, trust: this.deps.trust, queue: async () => this.queue.snapshot() });
        return ok("update", opts.rollback ? "rolled_back" : "applied", result, { apply: true, next: "this gbrain-dock does not run from the installed gbrain-dock.exe; start the installed one to use the new version" });
      }
      // A compiled gbrain-dock outside the install folder: install the release there and let the installed copy take over.
      const handTarget = plan.latest!.version;
      this.failed = null;
      this.active = { phase: "downloading", mode, target: handTarget, message: m("update.step.downloadingInstalled", { version: handTarget }), error: null, startedAt: ctx.now().toISOString() };
      this.startRecord(ctx, mode, plan.current, handTarget);
      void this.handOff(ctx, plan, handTarget).catch((e) => this.fail(e));
      return ok("update", "updating", this.snapshot(), { apply: true, next: "gbrain-dock serve stops and the installed copy starts by itself; progress: GET /update/progress" });
    }

    const target = opts.rollback ? (plan.previous.version ?? "previous") : plan.latest!.version;
    this.failed = null;
    this.active = { phase: "downloading", mode, target, message: m("update.step.downloading", { version: target }), error: null, startedAt: ctx.now().toISOString() };
    this.startRecord(ctx, mode, plan.current, target);
    void this.run(ctx, plan, mode, target, opts.background === true).catch((e) => this.fail(e));
    return ok("update", "updating", this.snapshot(), { apply: true, next: "gbrain-dock serve stops and starts again by itself; progress: GET /update/progress" });
  }

  private startRecord(ctx: Ctx, mode: UpdateMode, from: string, to: string): void {
    this.record = startAction(ctx, `app.${mode}`, { from, to });
    this.record.step("downloading");
  }

  private set(phase: SelfUpdatePhase, message: string): void {
    if (this.active) Object.assign(this.active, { phase, message });
    this.record?.step(phase);
  }

  private fail(error: unknown): void {
    const active = this.active;
    this.active = null;
    if (!active) return;
    this.record?.fail(error);
    const reason = this.record ? withLogId(errorMessage(error), this.record.id) : errorMessage(error);
    this.failed = { ...active, phase: "failed", message: m("update.step.failed"), error: reason };
    clearUpdatingFlag(this.ctx);
  }

  private async untilIdle(): Promise<void> {
    const deadline = Date.now() + (this.deps.queueWaitMs ?? QUEUE_WAIT_MS);
    for (;;) {
      const state = queueState(this.queue.snapshot());
      if (state.state !== "busy") return;
      this.set("waiting_queue", m("update.step.waitingQueue", { detail: state.detail }));
      if (Date.now() > deadline) throw new DockError("queue_busy", `the maintenance queue stayed busy (${state.detail}); the update was not applied`, "retry when the queue is empty");
      await Bun.sleep(this.deps.pollMs ?? 1000);
    }
  }

  private async run(ctx: Ctx, plan: UpdatePlan, mode: UpdateMode, target: string, background: boolean): Promise<void> {
    const layout = installLayout(ctx);
    assertPlainFiles(layout);
    mkdirSync(layout.dir, { recursive: true });
    if (mode === "update") await downloadRelease(ctx, plan, layout, this.deps.trust);
    await this.untilIdle();
    // The wait can be long: the file that is swapped in is checked again.
    if (mode === "update") await assertDownloaded(plan, layout, this.deps.trust);

    this.set("swapping", m("update.step.swapping"));
    const markerBefore = readMarker(layout);
    const now = ctx.now().toISOString();
    if (mode === "update") swapIn(layout);
    else swapBack(layout, true);
    writeMarker(layout, mode === "update" ? updateMarker(plan, "gbrain-dock serve", now) : rollbackMarker(plan, "gbrain-dock serve", now));

    const job: UpdateJob = {
      mode,
      startedAt: this.active!.startedAt,
      oldPid: process.pid,
      fromVersion: plan.current,
      targetVersion: target,
      relaunch: this.deps.relaunch(ctx, layout.exe),
      uiPort: ctx.config.uiPort,
      markerBefore,
      serverWasRunning: this.deps.serverState?.() === "running",
      reopenWindow: (await this.closeWindow(ctx)) && !background,
      stopTimeoutMs: this.deps.stopTimeoutMs ?? STOP_TIMEOUT_MS,
      startTimeoutMs: this.deps.startTimeoutMs ?? START_TIMEOUT_MS,
    };
    try {
      this.startHelper(ctx, layout, job, background);
    } catch (e) {
      // Nothing was stopped yet: put the old gbrain-dock.exe back and report, gbrain-dock keeps running.
      this.undoSwap(ctx, layout, job);
      throw new DockError("update_helper_failed", `the update helper could not be started (${errorMessage(e)}); gbrain-dock.exe was put back`);
    }
    this.set("stopping", m("update.step.restartingNew", { product: DISPLAY_NAME }));
    await this.deps.stop(`self update ${plan.current} -> ${target}`);
  }

  /** macOS: check the other app (downloaded or kept), wait for the queue, exchange the two, let the replaced one start the helper. */
  private async runMac(ctx: Ctx, plan: UpdatePlan, app: MacApp, mode: UpdateMode, target: string): Promise<void> {
    // After the exchange this path holds the version running now.
    let previousPath: string;
    if (mode === "rollback") {
      previousPath = (await assertKeptApp(app, plan.current)).path;
    } else {
      const platform = (this.deps.platform ?? hostPlatform).feedKey();
      const download = plan.latest!.platforms[platform]!;
      previousPath = await stageMacApp(ctx, app, { ...download, platform, version: target, feedUrl: plan.feedUrl! }, this.deps.trust);
    }
    await this.untilIdle();

    this.set("swapping", m("update.step.swapping"));
    const job: UpdateJob = {
      mode,
      startedAt: this.active!.startedAt,
      oldPid: process.pid,
      fromVersion: plan.current,
      targetVersion: target,
      relaunch: this.deps.relaunch(ctx, join(app.appPath, app.program)),
      uiPort: ctx.config.uiPort,
      markerBefore: null,
      serverWasRunning: this.deps.serverState?.() === "running",
      reopenWindow: false,
      macApp: { appPath: app.appPath, previousPath },
      stopTimeoutMs: this.deps.stopTimeoutMs ?? STOP_TIMEOUT_MS,
      startTimeoutMs: this.deps.startTimeoutMs ?? START_TIMEOUT_MS,
    };
    swapMacApps(app.appPath, previousPath);
    try {
      // The previous app now sits in the staging folder: it hosts the helper.
      this.startHelper(ctx, installLayout(ctx), job, true, join(previousPath, app.program));
    } catch (e) {
      // Nothing was stopped yet: the previous app goes back and this gbrain-dock keeps running.
      swapMacApps(app.appPath, previousPath);
      removeMacStaging(app.appPath);
      throw new DockError("update_helper_failed", `the update helper could not be started (${errorMessage(e)}); the previous app was put back`);
    }
    this.set("stopping", m("update.step.restartingNew", { product: DISPLAY_NAME }));
    await this.deps.stop(`self update ${plan.current} -> ${target}`);
  }

  /** Installs the release into the install folder, then the installed copy's helper starts the new supervisor once this one has exited. */
  private async handOff(ctx: Ctx, plan: UpdatePlan, target: string): Promise<void> {
    const layout = installLayout(ctx);
    // A failed start puts the previously installed copy back, so that copy's version and marker are what it restores.
    const installedBefore = readMarker(layout);
    await applyUpdate(ctx, { queue: async () => this.queue.snapshot(), by: "gbrain-dock serve", trust: this.deps.trust });
    this.set("restarting", m("update.step.restartingInstalled", { product: DISPLAY_NAME }));
    const job: UpdateJob = {
      mode: "update",
      startedAt: this.active!.startedAt,
      oldPid: process.pid,
      fromVersion: installedBefore?.version ?? plan.current,
      targetVersion: target,
      relaunch: this.deps.relaunch(ctx, layout.exe),
      uiPort: ctx.config.uiPort,
      markerBefore: installedBefore,
      serverWasRunning: this.deps.serverState?.() === "running",
      reopenWindow: false,
      stopTimeoutMs: this.deps.stopTimeoutMs ?? STOP_TIMEOUT_MS,
      startTimeoutMs: this.deps.startTimeoutMs ?? START_TIMEOUT_MS,
    };
    // The installed exe is the new version and nothing runs from it yet: it hosts the helper.
    this.startHelper(ctx, layout, job, true, layout.exe);
    await this.deps.stop(`handed over to ${layout.exe} (${plan.current} -> ${target})`);
  }

  private startHelper(ctx: Ctx, layout: Layout, job: UpdateJob, background: boolean, helperExe: string = layout.old): void {
    writeUpdateJob(ctx, { ...job, logId: this.record?.id });
    writeUpdatingFlag(ctx, { phase: "stopping", message: this.active!.message, target: job.targetVersion, startedAt: job.startedAt });
    // The swap renamed the running binary: gbrain-dock.old.exe is this very version, free to start again and not replaced by the swap back.
    // Started directly (detached, no window): a PC whose hidden console host ends at once would otherwise leave gbrain-dock stopped with no helper to start the new one.
    const helper = [helperExe, "update-run", ...(ctx.isolated ? ["--home", ctx.home] : [])];
    (this.deps.spawnHelper ?? ((cmd: string[]) => void spawnDetached(cmd)))(helper);
    if (!background) (this.deps.showIndicator ?? ((c: Ctx, text: string) => showUpdateIndicator(c, text)))(ctx, indicatorText());
  }

  private undoSwap(ctx: Ctx, layout: Layout, job: UpdateJob): void {
    rmSync(updateJobPath(ctx), { force: true });
    clearUpdatingFlag(ctx);
    try {
      swapBack(layout, job.mode === "rollback");
      if (job.markerBefore) writeMarker(layout, job.markerBefore);
    } catch (e) {
      // gbrain-dock.exe is guaranteed to exist after swapBack; if even that failed the error below tells the user.
      throw new DockError("replace_failed", `the update helper failed and the old gbrain-dock.exe could not be restored: ${errorMessage(e)}`);
    }
  }

  /** Closes the WebView2 management window (a separate process); true when one was open. */
  private async closeWindow(ctx: Ctx): Promise<boolean> {
    const record = readWindowRecord(ctx);
    const proc = this.deps.proc ?? realProcessOps;
    if (!record || record.closedAt || !proc.isAlive(record.pid)) return false;
    // The pid could belong to another program by now: only a `gbrain-dock ui-window` process is ended.
    if (!/ui-window/.test((await proc.commandLine(record.pid)) ?? "")) return false;
    await proc.killTree(record.pid);
    return true;
  }
}
