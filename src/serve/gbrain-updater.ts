// gbrain update inside `gbrain-dock serve`: one queue job per update (the queue stops the server first): back up the brain
// and the bun global folder, install the target ref, run gbrain's migrations, start the server, verify it (/health,
// MCP initialize + tools/list with gbrain-dock's token, one search, harness status unchanged) and on any failure stop the
// server and restore the backup. Before the job is queued (the server still running) bun resolves and downloads the target
// (`bun add -g --dry-run`): a version that cannot be installed ends the update there, nothing stopped, and is tried again a day later.
// A rollback job restores the newest kept backup the same way.
// A timer checks GitHub every gbrain.checkIntervalHours while gbrain.autoUpdate is on and installs what the channel names.
// The checks on the started server live in gbrain-verify.ts.

import { m } from "../core/i18n.ts";
import { isAddressHeld } from "../core/database-address.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../core/config.ts";
import { DockError } from "../core/contract.ts";
import { gbrainEnv, type Ctx } from "../core/context.ts";
import { inspectBrain } from "../core/brain.ts";
import { errorMessage } from "../core/errors.ts";
import { findBun, findGbrainCli, makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { SingleFlight } from "../core/single-flight.ts";
import { isInside } from "../maintenance/doc-discover-paths.ts";
import { getSecret } from "../core/secrets.ts";
import {
  checkGbrainUpdate, discardCopy, findRollbackTarget, clearInProgressMarker, clearMarkerOfRemovedBackup, gbrainTarget, keepMarkerWaiting, refuseWhileRecoveryWaits, settleMarker, installGbrainRef, isUpdateWanted, listBackups,
  locateGbrainPackage, otherGlobalDependencies, pruneBackups, readInstalledGbrain, readUpdateState, realExec, restoreBackup,
  runGbrainMigrations, scheduleOf, withAvailability, writeUpdateState, KEEP_BACKUPS, STABLE_CHANNEL, type ExecFn,
  type GbrainBackup, type GbrainBuild, type GbrainUpdateResult, type GbrainUpdateState, type LatestGbrain,
} from "../core/gbrain-update.ts";
import { backUpBeforeUpdate, databaseBackupFailure, finishUpdate } from "./gbrain-update-backup.ts";
import { runRollback, type RollbackSteps } from "./gbrain-rollback-job.ts";
import { updateOverOwedRestore } from "./gbrain-restore-update.ts";
import { isRestoreUpgradeOwed } from "../database/move-back-journal.ts";
import { abortedIfNotInstallable, holdForPerson, refuseUnconfirmed, refuseWhileBrainHalfMade, type UpdateJob, type UpdateRequest } from "./gbrain-update-precheck.ts";
import { defaultHarnessSnapshot, reapplyHarness, verifyGbrain, type VerifyInput } from "./gbrain-verify.ts";
import { probeHealth, type FetchLike } from "./probes.ts";
import type { InstallGate } from "./quiet.ts";
import type { MaintenanceQueue, QueueServer } from "./queue.ts";

export { defaultHarnessSnapshot, verifyGbrain, type VerifyInput } from "./gbrain-verify.ts";
export interface GbrainUpdaterDeps {
  queue: MaintenanceQueue;
  server: QueueServer;
  fetch?: FetchLike;
  exec?: ExecFn;
  gbrain?: (ctx: Ctx) => GbrainRunner;
  /** One-line view of every harness target's connection; compared before and after. */
  harnessSnapshot?: (ctx: Ctx) => Promise<string>;
  /** The checks run on the started server; throws to trigger the rollback. Defaults to verifyGbrain. */
  verify?: (input: VerifyInput) => Promise<string[]>;
  /**
   * Re-runs gbrain's official setup and re-applies gbrain-dock's items once the new version passed its checks; throws to roll
   * back. Defaults to reapplyHarness.
   */
  reapplyHarness?: (ctx: Ctx, harnessBefore: string) => Promise<string>;
  /** Extra check after the built-in ones (tests force a failure with it). */
  extraVerify?: (input: VerifyInput) => Promise<void>;
  /** The mcp-token; defaults to the stored secret. */
  mcpToken?: (ctx: Ctx) => Promise<string | null>;
  /** bun executable; defaults to findBun. */
  bun?: (ctx: Ctx) => string | null;
  log?: (line: string, level?: "ERROR") => void;
  /** Automatic check tick; 0 turns the timer off. */
  tickMs?: number;
  /** Delay before the first automatic check after start. */
  firstTickMs?: number;
  healthTimeoutMs?: number;
  /** Whether an automatic install may start now (see quiet.ts); the check itself always runs. Absent: always. */
  gate?: () => InstallGate;
  /** Why an automatic install waits for programs running from bun's global folder (checked after the gate), or null. Absent: never. */
  sessionsHold?: () => Promise<string | null>;
  /** Time of the last tool call to gbrain that gbrain-dock did not make itself (epoch ms), or null; a manual Update asks first when it was minutes ago. Absent: never asks. */
  lastToolCallAt?: () => number | null;
}

const startingError = () => new DockError("already_running", "a gbrain update or rollback is already being started", "gbrain-dock gbrain-update  (progress)");

export type Phase = "queued" | "precheck" | "backup" | "install" | "migrate" | "start" | "verify" | "harness" | "restore" | "done";

export class GbrainUpdater {
  private progress: { action: "update" | "rollback"; phase: Phase; startedAt: string } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private firstTimer: ReturnType<typeof setTimeout> | null = null;
  private ticking = false;
  /** Covers the checks before `progress` is set, so an update and a rollback (or two clicks) cannot both get queued. */
  private readonly starting = new SingleFlight();
  /** The deferral already logged, so each tick does not repeat it. */
  private deferNote = "";
  private deferReason: string | null = null;
  private readonly log: (line: string, level?: "ERROR") => void;

  constructor(private readonly ctx: Ctx, private readonly deps: GbrainUpdaterDeps) {
    this.log = deps.log ?? (() => {});
  }

  /** config.json as saved now; port, bind and uiPort stay those the supervisor runs with. */
  private freshCtx(): Ctx {
    const config = loadConfig(this.ctx.stateDir);
    config.port = this.ctx.config.port;
    config.bind = this.ctx.config.bind;
    config.uiPort = this.ctx.config.uiPort;
    return { ...this.ctx, config };
  }

  get isBusy(): boolean { return this.progress !== null; }
  status(): GbrainUpdateState {
    const ctx = this.freshCtx();
    return this.withSchedule(ctx, withAvailability(readUpdateState(ctx), ctx.now()));
  }

  private withSchedule(ctx: Ctx, state: Omit<GbrainUpdateState, "inProgress">): GbrainUpdateState {
    return { ...scheduleOf(ctx, state, this.deferReason), ...holdForPerson(ctx, state), inProgress: this.progress ? { ...this.progress } : null };
  }

  async check(): Promise<GbrainUpdateState> {
    const state = await checkGbrainUpdate(this.freshCtx(), { fetch: this.deps.fetch });
    this.log(state.lastCheckError ? `gbrain check failed: ${state.lastCheckError}` : `gbrain check: installed ${state.current?.version ?? "none"}, ${state.channel} is ${state.latest?.version ?? "?"}${state.updateAvailable ? " (update available)" : ""}`);
    return this.withSchedule(this.freshCtx(), state);
  }

  /** forRollback: a missing brain or package is what the rollback repairs. */
  private async preflight(ctx: Ctx, forRollback = false): Promise<{ token: string; bun: string }> {
    refuseWhileBrainHalfMade(ctx, !forRollback);
    if (!forRollback) refuseWhileRecoveryWaits(ctx);
    if (this.progress) throw new DockError("already_running", `a gbrain ${this.progress.action} is already ${this.progress.phase === "queued" ? "queued" : "running"}`, "gbrain-dock gbrain-update  (progress)");
    if (!forRollback && !locateGbrainPackage(ctx)) throw new DockError("gbrain_not_installed", "gbrain is not installed as a bun global package; gbrain-dock updates only that install", "gbrain-dock setup --apply");
    if (!forRollback && !inspectBrain(ctx).initialized) throw new DockError("brain_not_initialized", "the brain is not initialized; the update verifies a running brain", "gbrain-dock setup --apply");
    const token = await (this.deps.mcpToken ?? ((c: Ctx) => getSecret(c, "mcp-token")))(ctx);
    if (!token) throw new DockError("mcp_token_missing", "gbrain-dock holds no MCP token; the update verifies the server through MCP with it", "gbrain-dock setup --apply");
    const bun = (this.deps.bun ?? findBun)(ctx);
    if (!bun) throw new DockError("bun_not_found", "bun was not found", "gbrain-dock doctor");
    return { token, bun };
  }

  /**
   * Install the channel's build (or `target`) as one queue job. Resolves `started` at once; `done` settles with the
   * recorded result. Throws up_to_date when nothing newer is there (unless force).
   */
  apply(opts: UpdateRequest = { trigger: "manual" }): Promise<{ started: GbrainUpdateState; done: Promise<GbrainUpdateResult> }> {
    return this.starting.run(() => this.queueUpdate(opts), startingError);
  }

  private async queueUpdate(opts: UpdateRequest): Promise<{ started: GbrainUpdateState; done: Promise<GbrainUpdateResult> }> {
    const ctx = this.freshCtx();
    const { token, bun } = await this.preflight(ctx);
    const channel = ctx.config.gbrain.channel;
    const { latest, spec } = await gbrainTarget(ctx, this.deps.fetch);
    writeUpdateState(ctx, { latest, lastCheckAt: ctx.now().toISOString(), lastCheckError: null });
    const installed = readInstalledGbrain(ctx);
    if (!opts.force && !isUpdateWanted(channel, installed, latest)) {
      throw new DockError("up_to_date", `gbrain ${installed?.version ?? "?"} is current for channel ${channel} (${latest.version ?? latest.commit})`);
    }
    refuseUnconfirmed(ctx, opts, this.deps.lastToolCallAt);
    this.progress = { action: "update", phase: "queued", startedAt: ctx.now().toISOString() };
    let harnessBefore: string;
    try {
      harnessBefore = await (this.deps.harnessSnapshot ?? defaultHarnessSnapshot)(ctx);
    } catch (e) {
      // Without the "before" view the comparison cannot run: refuse rather than update unverified.
      this.progress = null;
      throw new DockError("harness_status_failed", m("update.error.toolsStatusUpdate", { error: errorMessage(e) }));
    }
    const job = { token, bun, latest, spec, from: installed, harnessBefore, isUserRequested: opts.trigger === "manual", isDatabaseBackupSkipped: opts.trigger === "manual" && opts.isDatabaseBackupSkipped === true };
    this.log(`gbrain update starting (${opts.trigger}): ${installed?.version ?? "?"} -> ${latest.version ?? latest.commit} (${channel})`);
    const done = this.settle(ctx, this.checkThenQueue(ctx, job, opts.trigger));
    return { started: this.status(), done };
  }

  /**
   * The server keeps running until bun has fetched the target and everything it needs: a version that cannot be installed
   * (a package missing from the registry or mirror, a blocked or slow network) ends here as `aborted`, nothing stopped or changed.
   */
  private async checkThenQueue(ctx: Ctx, job: UpdateJob, trigger: "manual" | "auto"): Promise<GbrainUpdateResult> {
    const { latest } = job;
    this.setPhase("precheck", []);
    const notInstallable = await abortedIfNotInstallable(ctx, job, { exec: this.deps.exec, log: this.log });
    if (notInstallable) return notInstallable;
    this.setPhase("queued", []);
    this.log(`gbrain update queued (${trigger}): ${job.from?.version ?? "?"} -> ${latest.version ?? latest.commit} (${ctx.config.gbrain.channel})`);
    return this.submitJob(`update gbrain to ${latest.version ?? latest.commit} (${ctx.config.gbrain.channel})`, () => this.runUpdate(ctx, job));
  }

  /** One queue job; the result carries how long the server was stopped for it (read from the finished job). */
  private async submitJob(label: string, run: () => Promise<GbrainUpdateResult>): Promise<GbrainUpdateResult> {
    const { job, result } = this.deps.queue.submit({ kind: "gbrain_upgrade", label, run, describe: (r: GbrainUpdateResult) => `${r.state}: ${r.steps.join(", ")}` });
    const outcome = await result;
    const serverDownMs = this.deps.queue.get(job.id)?.serverDownMs;
    return serverDownMs === undefined ? outcome : { ...outcome, serverDownMs };
  }

  /** Restore the newest kept backup (code and brain) as one queue job; the current state is backed up first. */
  rollback(): Promise<{ started: GbrainUpdateState; done: Promise<GbrainUpdateResult> }> {
    return this.starting.run(() => this.queueRollback(), startingError);
  }

  private async queueRollback(): Promise<{ started: GbrainUpdateState; done: Promise<GbrainUpdateResult> }> {
    const ctx = this.freshCtx();
    const { token } = await this.preflight(ctx, true);
    const target = findRollbackTarget(listBackups(ctx));
    if (!target || !(locateGbrainPackage(ctx) || existsSync(join(target.dir, "package")))) throw new DockError("no_backup", "no gbrain backup to roll back to", "a backup is made by each update");
    let harnessBefore: string;
    try {
      harnessBefore = await (this.deps.harnessSnapshot ?? defaultHarnessSnapshot)(ctx);
    } catch (e) {
      // Same rule as the update: the comparison needs the "before" view.
      throw new DockError("harness_status_failed", m("update.error.toolsStatusRollback", { error: errorMessage(e) }));
    }
    this.progress = { action: "rollback", phase: "queued", startedAt: ctx.now().toISOString() };
    const from = readInstalledGbrain(ctx);
    this.log(`gbrain rollback queued: ${from?.version ?? "?"} -> ${target.manifest.build.version ?? "?"}`);
    const result = this.submitJob(`roll back gbrain to ${target.manifest.build.version ?? target.manifest.build.commit ?? "the previous version"}`, () => runRollback(this.jobSteps(), ctx, { token, target, from, harnessBefore }));
    const done = this.settle(ctx, result);
    return { started: this.status(), done };
  }

  /** Waits for the job; records the outcome and checks the server once more after a restore. */
  private async settle(ctx: Ctx, result: Promise<GbrainUpdateResult>): Promise<GbrainUpdateResult> {
    let outcome: GbrainUpdateResult;
    try {
      outcome = await result;
    } catch (e) {
      // The job threw past its own handling (a bug or a queue failure): record it as failed.
      outcome = { action: this.progress?.action ?? "update", state: "failed", from: null, to: null, at: ctx.now().toISOString(), error: errorMessage(e), steps: [] };
    }
    if (outcome.state === "rolled_back" || outcome.state === "rollback_done") {
      const health = await probeHealth(ctx.config.port, { fetch: this.deps.fetch, host: ctx.config.bind, timeoutMs: 5000 });
      outcome.steps.push(health.ok ? `server healthy after restore (${health.version})` : "server not healthy after restore");
    }
    outcome = settleMarker(ctx, outcome);
    writeUpdateState(ctx, { lastResult: outcome });
    this.progress = null;
    this.log(`gbrain ${outcome.action} ${outcome.state}${outcome.error ? `: ${outcome.error}` : ""}${outcome.serverDownMs != null ? ` (server stopped ${(outcome.serverDownMs / 1000).toFixed(1)} s)` : ""}`, outcome.state === "failed" || outcome.state === "rolled_back" ? "ERROR" : undefined); // the reason is translated, so its words cannot give the level
    return outcome;
  }

  private setPhase(phase: Phase, steps: string[], note?: string): void {
    if (this.progress) this.progress.phase = phase;
    if (note) steps.push(note);
  }
  private async startAndVerify(ctx: Ctx, input: VerifyInput, steps: string[]): Promise<void> {
    this.setPhase("start", steps);
    await this.deps.server.start();
    await this.deps.server.waitHealthy(this.deps.healthTimeoutMs ?? 120_000);
    steps.push("server started");
    this.setPhase("verify", steps);
    const verify = this.deps.verify ?? ((i: VerifyInput) => verifyGbrain(i, { fetch: this.deps.fetch, harnessSnapshot: this.deps.harnessSnapshot ?? defaultHarnessSnapshot }));
    const passed = await verify(input);
    if (this.deps.extraVerify) await this.deps.extraVerify(input);
    steps.push(`verified: ${passed.join("; ")}`);
    this.setPhase("harness", steps);
    steps.push(await this.reapply(ctx, input.harnessBefore));
  }
  private reapply(ctx: Ctx, harnessBefore: string): Promise<string> {
    const snapshot = this.deps.harnessSnapshot ?? defaultHarnessSnapshot;
    return this.deps.reapplyHarness ? this.deps.reapplyHarness(ctx, harnessBefore) : reapplyHarness(ctx, harnessBefore, { harnessSnapshot: snapshot });
  }

  private async restoreAfterFailure(ctx: Ctx, backup: GbrainBackup, steps: string[], harnessBefore: string, onBrainKept?: (path: string) => void): Promise<string | null> {
    this.setPhase("restore", steps);
    let keptBrain: string | null = null;
    try {
      await this.deps.server.stop({ maintenance: true });
      const rebind = await restoreBackup(ctx, backup, { gbrain: this.runner(ctx), onNotCompared: (path) => (keptBrain = path) });
      clearInProgressMarker(ctx);
      discardCopy(ctx, backup.dir);
      if (keptBrain) onBrainKept?.(keptBrain);
      steps.push(`restored ${backup.manifest.build.version ?? "previous"} from backup${rebind ? ` (${rebind})` : ""}${keptBrain ? `; its pages could not be counted, so the replaced brain stays at ${keptBrain}` : ""}`);
      // The new version may have rewritten gbrain's blocks and hooks already: run the restored version's setup again.
      // A failure here is reported and does not undo the restore.
      try {
        steps.push(await this.reapply(ctx, harnessBefore));
      } catch (e) {
        // The restore itself succeeded; the connection problem is reported in the steps.
        steps.push(`AI tool connections after the restore: ${errorMessage(e)}`);
      }
      return null;
    } catch (e) {
      // The restore itself failed: the backup folder stays for a manual restore and the result says so.
      steps.push(`restore failed: ${errorMessage(e)}`);
      return `${m("update.error.restoreFailed", { dir: backup.dir, error: errorMessage(e) })}${(await keepMarkerWaiting(ctx, backup, e)) ?? ""}`;
    }
  }

  private jobSteps(): RollbackSteps {
    return {
      runner: (ctx) => this.runner(ctx),
      setPhase: (phase, steps) => this.setPhase(phase, steps),
      startAndVerify: (ctx, input, steps) => this.startAndVerify(ctx, input, steps),
      restoreAfterFailure: (ctx, backup, steps, harnessBefore) => this.restoreAfterFailure(ctx, backup, steps, harnessBefore),
    };
  }

  private runner = (ctx: Ctx): GbrainRunner => (this.deps.gbrain ?? makeGbrainRunner)(ctx);

  private async runUpdate(ctx: Ctx, job: UpdateJob): Promise<GbrainUpdateResult> {
    const steps: string[] = [];
    const to: GbrainBuild = { version: job.latest.version, commit: job.latest.commit };
    const result = (state: GbrainUpdateResult["state"], error: string | null): GbrainUpdateResult => ({ action: "update", state, from: job.from ? { version: job.from.version, commit: job.from.commit } : null, to, at: ctx.now().toISOString(), error, steps });
    const location = locateGbrainPackage(ctx);
    if (!location || isAddressHeld(ctx)) return result("aborted", location ? m("shown.server.addressHeld") : "gbrain is no longer installed as a bun global package; nothing was changed");
    if (isRestoreUpgradeOwed(ctx)) return updateOverOwedRestore(ctx, job, location, { runner: this.runner, exec: this.deps.exec });
    this.setPhase("backup", steps);
    let backup: GbrainBackup;
    try {
      backup = await backUpBeforeUpdate(ctx, location, this.runner(ctx), steps, job.isDatabaseBackupSkipped);
      steps.push(`backup ${backup.dir}`);
      const pruned = pruneBackups(ctx, KEEP_BACKUPS);
      if (pruned.length) steps.push(`pruned ${pruned.length} old backup(s)`);
    } catch (e) {
      // The backup moves nothing irreversibly: report that the install did not start.
      clearMarkerOfRemovedBackup(ctx);
      return { ...result("aborted", `backup failed, nothing was changed: ${errorMessage(e)}`), ...databaseBackupFailure(e) };
    }
    try {
      this.setPhase("install", steps);
      const spec = job.spec;
      const env = gbrainEnv(ctx, { BUN_BE_BUN: "1" });
      const version = await installGbrainRef(location, spec, { bun: job.bun, env, exec: this.deps.exec ?? realExec, otherDependencies: otherGlobalDependencies(join(backup.dir, "package")) });
      if (to.version && version !== to.version) throw new Error(`installed ${spec} reports version ${version}, expected ${to.version}`);
      to.version = version;
      steps.push(`installed ${version}`);
      this.setPhase("migrate", steps);
      const gbrain = this.runner(ctx);
      await runGbrainMigrations(gbrain);
      steps.push("migrations applied");
      await this.startAndVerify(ctx, { ctx, expectedVersion: version, token: job.token, harnessBefore: job.harnessBefore }, steps);
    } catch (e) {
      // Any failure after the backup: stop the server, put the backup back; the queue restarts the old version.
      const reason = errorMessage(e);
      const failedPhase = this.progress?.phase ?? null;
      steps.push(`failed: ${reason}`);
      let replacedBrainDir: string | null = null;
      const restoreError = await this.restoreAfterFailure(ctx, backup, steps, job.harnessBefore, (path) => (replacedBrainDir = path));
      return { ...result(restoreError ? "failed" : "rolled_back", restoreError ? `${reason}; ${restoreError}` : reason), failedPhase, replacedBrainDir, unrestoredDatabaseBackup: backup.databaseBackupName };
    }
    finishUpdate(ctx, { ref: job.latest.ref, commit: job.latest.commit, version: to.version, installedAt: ctx.now().toISOString() }, job.isUserRequested);
    this.setPhase("done", steps);
    return result("updated", null);
  }

  /** One automatic check (force: ignore the interval, used once after start); installs when the channel names another build and that build did not fail before. */
  async tick(force = false): Promise<void> {
    if (this.ticking || this.progress) return;
    this.ticking = true;
    try {
      const ctx = this.freshCtx();
      const settings = ctx.config.gbrain;
      if (!settings.autoUpdate || !ctx.config.update.check) return;
      // An isolated (--home) run never updates a gbrain that lives outside its home (the real user's install).
      const cli = findGbrainCli(ctx);
      if (ctx.isolated && cli && !isInside(cli, ctx.home)) {
        this.log(`gbrain auto-update skipped: isolated run, ${cli} is outside ${ctx.home}`);
        return;
      }
      const saved = readUpdateState(ctx);
      const last = saved.lastCheckAt ? Date.parse(saved.lastCheckAt) : 0;
      const isChannelChanged = !saved.latest || saved.latest.ref !== settings.channel;
      const isDue = force || isChannelChanged || ctx.now().getTime() - last >= settings.checkIntervalHours * 3_600_000;
      // Between checks the saved result decides, so a deferred install is retried at every tick.
      const state = isDue ? await this.check() : this.status();
      if (!state.updateAvailable || !state.latest) return;
      if (state.autoHold) {
        this.log(`gbrain auto-update: ${state.autoHold}`);
        return;
      }
      const gate = this.deps.gate?.() ?? { ok: true as const };
      const holdReason = gate.ok ? ((await this.deps.sessionsHold?.()) ?? null) : gate.reason;
      if (holdReason) {
        const note = `${state.latest.version ?? state.latest.commit}: ${holdReason}`;
        if (note !== this.deferNote) this.log(`gbrain_upgrade auto finished: held (${note}); installing at the next quiet moment`);
        [this.deferNote, this.deferReason] = [note, holdReason];
        return;
      }
      this.deferNote = "";
      this.deferReason = null;
      if (settings.channel !== STABLE_CHANNEL) this.log(`gbrain channel pinned to ${settings.channel}: installing it once`);
      const { done } = await this.apply({ trigger: "auto" });
      await done;
    } catch (e) {
      // Not ready (no brain, no token), up to date, or a check error: logged; the next interval tries again.
      this.log(`gbrain auto-update: ${errorMessage(e)}`);
    } finally {
      this.ticking = false;
    }
  }

  start(): void {
    const tickMs = this.deps.tickMs ?? 10 * 60_000;
    if (tickMs === 0 || this.timer) return;
    this.firstTimer = setTimeout(() => void this.tick(true), this.deps.firstTickMs ?? 60_000);
    this.timer = setInterval(() => void this.tick(), tickMs);
  }

  stop(): void {
    if (this.firstTimer) clearTimeout(this.firstTimer);
    if (this.timer) clearInterval(this.timer);
    this.firstTimer = null;
    this.timer = null;
  }
}
