// Automatic gbrain-dock release updates inside `gbrain-dock serve`: a first check shortly after start (two minutes, or the whole
// interval when that is shorter), then every update.checkIntervalHours. A newer release is handed to the self update
// (self-update.ts) when update.auto is on (see core/update-auto.ts), the install gate is open (quiet.ts: queue idle and no
// recent AI tool call, or a maintenance window) and this exact version did not already fail here in the last 24 hours.
// A deferred release is retried every minute against the gate, and a gate that stayed closed for 24 hours relaxes to one
// quiet minute. With auto off the check only records that a version is available.

import { loadConfig } from "../core/config.ts";
import { m } from "../core/i18n.ts";
import type { QueueSnapshot } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { isCompiledDock } from "../core/runtime-install.ts";
import { planUpdate, type UpdatePlan } from "../core/update.ts";
import { autoUpdateSetting } from "../core/update-auto.ts";
import type { SelfUpdater } from "./self-update.ts";
import type { Why } from "../core/reason-codes.ts";
import { MAX_DEFER_MS, RELAXED_QUIET_MS, type InstallGate } from "./quiet.ts";
import { readUpdateResult } from "./update-job.ts";

/** A release that failed to install is not tried again for this long. */
export const RETRY_HOLD_MS = 24 * 60 * 60_000;
const FIRST_CHECK_MS = 2 * 60_000;
const HOUR_MS = 3_600_000;

export interface AutoUpdateHold {
  version: string;
  until: string;
  reason: string;
  /** `reason` as a screen says it. */
  said?: string;
  /** `reason` as a code the screen says. */
  why?: Why;
}

/** What GET /update/progress reports about the automatic check. */
export interface AutoUpdateView {
  /** The setting that counts now (update.auto, or the default for this kind of run). */
  auto: boolean;
  autoExplicit: boolean;
  intervalHours: number;
  nextCheckAt: string | null;
  lastCheckAt: string | null;
  /** Newest release the last check saw, when it is newer than the running version. */
  availableVersion: string | null;
  lastError: string | null;
  /** The release that is not retried for now, and why. */
  hold: AutoUpdateHold | null;
  /** Why the available release is not installed yet (the quiet-time gate), null when it is not waiting for it. */
  deferred: string | null;
  /** The installed gbrain-dock.exe, when this gbrain-dock runs from somewhere else and moving to it failed (see notInstalledError). */
  notInstalled: string | null;
  /** Why the automatic move to the installed copy failed. */
  notInstalledError: string | null;
  /** Where to download the available release when this platform cannot update itself (macOS dmg), else null. */
  manualUrl: string | null;
}

export interface AutoUpdaterDeps {
  ctx: Ctx;
  queue: { snapshot(): QueueSnapshot };
  selfUpdate: Pick<SelfUpdater, "start" | "progress">;
  /** Whether the install may start now (quiet.ts); a gate closed for MAX_DEFER_MS is asked with the relaxed quiet time. */
  gate: (opts?: { quietMs?: number }) => InstallGate;
  log: (message: string) => void;
  /** Plan for the check (default: planUpdate against the configured feed). */
  plan?: (ctx: Ctx, queue: () => Promise<QueueSnapshot>) => Promise<UpdatePlan>;
  /** Overrides update.checkIntervalHours and the first-check delay (tests). */
  intervalMs?: number;
  firstDelayMs?: number;
}

/** config.json as it is now, with the ports this serve runs with (the same view the engine API gives each request). */
function freshCtx(ctx: Ctx): Ctx {
  const config = loadConfig(ctx.stateDir);
  config.port = ctx.config.port;
  config.bind = ctx.config.bind;
  config.uiPort = ctx.config.uiPort;
  return { ...ctx, apply: true, config };
}

const RECHECK_POLL_MS = 60_000;

export class AutoUpdater {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = true;
  private nextCheckAt: Date | null = null;
  private waitFrom: { baseAt: number; isFirst: boolean } | null = null;
  private lastCheckAt: Date | null = null;
  private available: string | null = null;
  private lastError: string | null = null;
  private notInstalledTarget: string | null = null;
  private notInstalledError: string | null = null;
  /** Versions this serve handed to the self update, with when and (once known) why they did not install. */
  private readonly attempts = new Map<string, { at: number; error: string | null }>();
  /** Versions already mentioned in the log for the current reason, so each check does not repeat the line. */
  private readonly noted = new Set<string>();
  /** A release that is waiting for the install gate, and since when. */
  private pending: { plan: UpdatePlan; since: number; reason: string } | null = null;
  private checking = false;
  private manualUrl: string | null = null;

  constructor(private readonly deps: AutoUpdaterDeps) {}

  start(): void {
    this.stopped = false;
    this.schedule(true);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.nextCheckAt = null;
    this.waitFrom = null;
    this.pending = null;
  }

  view(): AutoUpdateView {
    const { ctx } = this.deps;
    const setting = autoUpdateSetting(ctx);
    return {
      auto: setting.enabled,
      autoExplicit: setting.explicit,
      intervalHours: this.intervalMs(freshCtx(ctx)) / HOUR_MS,
      nextCheckAt: this.liveNextCheck(freshCtx(ctx))?.toISOString() ?? null,
      lastCheckAt: this.lastCheckAt?.toISOString() ?? null,
      availableVersion: this.available,
      lastError: this.lastError,
      hold: this.available ? this.holdFor(this.available) : null,
      deferred: this.available && this.pending ? this.pending.reason : null,
      notInstalled: this.available && this.notInstalledError ? this.notInstalledTarget : null,
      notInstalledError: this.available ? this.notInstalledError : null,
      manualUrl: this.available ? this.manualUrl : null,
    };
  }

  /** The next check by the interval as set now, so a changed setting shows at once. */
  private liveNextCheck(ctx: Ctx): Date | null {
    if (!this.nextCheckAt || !this.waitFrom) return this.nextCheckAt;
    return new Date(this.waitFrom.baseAt + this.waitWait(ctx, this.waitFrom.isFirst));
  }

  private waitWait(ctx: Ctx, isFirst: boolean): number {
    const interval = this.intervalMs(ctx);
    return isFirst ? (this.deps.firstDelayMs ?? Math.min(FIRST_CHECK_MS, interval)) : interval;
  }

  private intervalMs(ctx: Ctx): number {
    return this.deps.intervalMs ?? ctx.config.update.checkIntervalHours * HOUR_MS;
  }

  /** Waits until baseAt + the interval; the interval is read again on every wake-up, so a changed setting applies without a restart. */
  private schedule(isFirst: boolean, baseAt = Date.now()): void {
    if (this.stopped) return;
    const dueAt = baseAt + this.waitWait(freshCtx(this.deps.ctx), isFirst);
    this.waitFrom = { baseAt, isFirst };
    this.nextCheckAt = new Date(dueAt);
    const delay = Math.min(Math.max(dueAt - Date.now(), 0), RECHECK_POLL_MS);
    this.timer = setTimeout(() => {
      if (this.stopped) return;
      if (this.pending && !this.checking) void this.consider(this.pending.plan);
      if (Date.now() < this.waitFrom!.baseAt + this.waitWait(freshCtx(this.deps.ctx), isFirst)) return this.schedule(isFirst, baseAt);
      void this.check().finally(() => this.schedule(false));
    }, delay);
  }

  /** The release that must not be retried yet: it failed on this serve, or the helper rolled it back or failed within 24 hours. */
  private holdFor(version: string): AutoUpdateHold | null {
    const attempt = this.attempts.get(version);
    if (attempt && Date.now() - attempt.at < RETRY_HOLD_MS) {
      const failed = this.deps.selfUpdate.progress();
      const reason = attempt.error ?? (failed.phase === "failed" && failed.target === version ? failed.error : null) ?? "the automatic update did not complete";
      const hasError = !!(attempt.error || (failed.phase === "failed" && failed.error));
      return { version, until: new Date(attempt.at + RETRY_HOLD_MS).toISOString(), reason, said: hasError ? reason : m("shown.update.didNotComplete"), ...(hasError ? {} : { why: { code: "selfDidNotComplete" } }) };
    }
    const result = readUpdateResult(this.deps.ctx);
    if (!result || result.outcome === "updated" || result.targetVersion !== version) return null;
    const finished = Date.parse(result.finishedAt);
    if (!Number.isFinite(finished) || Date.now() - finished >= RETRY_HOLD_MS) return null;
    const how = result.outcome === "rolled_back" ? "rolled back to the previous version" : "failed";
    const said = m(result.outcome === "rolled_back" ? "shown.update.rolledBack" : "shown.update.failed", { version });
    return { version, until: new Date(finished + RETRY_HOLD_MS).toISOString(), reason: `the update to ${version} ${how}${result.error ? `: ${result.error}` : ""}`, said: result.error ? `${said}: ${result.error}` : said, why: { code: result.outcome === "rolled_back" ? "selfRolledBack" : "selfFailed", values: { version }, cause: result.errorWhy } };
  }

  private note(key: string, message: string): void {
    if (this.noted.has(key)) return;
    this.noted.add(key);
    this.deps.log(message);
  }

  /** One check; never throws (the timer keeps going). */
  async check(): Promise<void> {
    this.checking = true;
    try {
      await this.fetchPlan();
    } finally {
      this.checking = false;
    }
  }

  private async fetchPlan(): Promise<void> {
    const ctx = freshCtx(this.deps.ctx);
    if (!ctx.config.update.check) {
      this.available = null;
      this.pending = null;
      this.lastError = null;
      return;
    }
    const queue = async () => this.deps.queue.snapshot();
    let plan: UpdatePlan;
    try {
      plan = await (this.deps.plan ?? ((c, q) => planUpdate(c, { queue: q })))(ctx, queue);
    } catch (e) {
      // An unreachable feed is retried at the next check; the UI shows the reason.
      this.lastError = errorMessage(e);
      this.deps.log(`release check failed: ${this.lastError}`);
      return;
    }
    this.lastError = null;
    this.lastCheckAt = new Date();
    if (plan.action !== "update" || !plan.latest) {
      this.available = null;
      this.pending = null;
      return;
    }
    this.available = plan.latest.version;
    await this.consider(plan);
  }

  /** Hands a newer release to the self update when nothing holds it back; a release waiting for the gate stays in `pending`. */
  private async consider(plan: UpdatePlan): Promise<void> {
    const ctx = freshCtx(this.deps.ctx);
    const version = plan.latest!.version;
    if (this.pending?.plan.latest?.version !== version) this.pending = null;
    const { phase, error: failure } = this.deps.selfUpdate.progress();
    if (phase === "failed" && !plan.runningInstalled && failure) this.notInstalledError = failure;
    if (phase !== "idle" && phase !== "failed") return;
    // A platform that cannot replace its own app (macOS) only reports the new version and where to download it: no attempt, no daily failure.
    if (!plan.selfUpdate.supported) {
      this.manualUrl = plan.selfUpdate.manualUrl;
      this.note(`manual:${version}`, `gbrain-dock ${version} is available; this platform installs updates by hand: download ${plan.selfUpdate.manualUrl}`);
      return;
    }
    if (!autoUpdateSetting(ctx).enabled) {
      this.note(`off:${version}`, `gbrain-dock ${version} is available; automatic update is off, nothing is installed`);
      return;
    }
    const hold = this.holdFor(version);
    if (hold) {
      this.note(`hold:${version}:${hold.until}`, `gbrain-dock ${version} is not retried until ${hold.until}: ${hold.reason}`);
      return;
    }
    this.notInstalledTarget = plan.target;
    if (plan.runningInstalled) this.notInstalledError = null;
    else if (!isCompiledDock(plan.runningExe)) {
      this.note(`dev:${version}`, `gbrain-dock ${version} is available; this gbrain-dock is not a compiled gbrain-dock.exe, so it is not replaced automatically`);
      return;
    }
    const since = this.pending?.since ?? Date.now();
    const gate = this.deps.gate(Date.now() - since >= MAX_DEFER_MS ? { quietMs: RELAXED_QUIET_MS } : undefined);
    if (!gate.ok) {
      this.pending = { plan, since, reason: gate.reason };
      this.note(`defer:${version}:${gate.reason}`, `gbrain-dock ${version} is available; ${gate.reason}, updating at the next quiet moment`);
      return;
    }
    this.pending = null;
    this.attempts.set(version, { at: Date.now(), error: null });
    this.deps.log(`gbrain-dock ${version} is available (running ${plan.current}${plan.runningInstalled ? "" : `, outside ${plan.target}`}); starting the automatic update`);
    try {
      await this.deps.selfUpdate.start(ctx, { background: true });
    } catch (e) {
      // The self update refused to start (download, feed or state problem): the version is held back like a failed one.
      const reason = errorMessage(e);
      this.attempts.set(version, { at: Date.now(), error: reason });
      if (!plan.runningInstalled) this.notInstalledError = reason;
      this.deps.log(`automatic update to ${version} did not start: ${reason}`);
    }
  }
}
