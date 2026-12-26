// Supervisor for exactly one gbrain HTTP server (`bun <gbrain>/src/cli.ts serve --http`).
// PGLite lets only one process open the brain: never a second server (a user's own gbrain server is used or reported),
// never a kill of a server it did not start (orphan cleanup only takes the pid in our own pid file).
import { mkdirSync } from "node:fs";
import type { EngineStatus, ExternalServer, PortConflict } from "../core/contract.ts";
import { gbrainEnv, withSavedConfig, type Ctx } from "../core/context.ts";
import { databasePassword } from "../core/database-secret.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { gbrainLlmEnv } from "../core/llm.ts";
import { readBrainHolder, type BrainHolder } from "./brain-holder.ts";
import { checkExternalServer, externalServerSaid, maintenanceRefusal } from "./external-server.ts";
import { killOrphanServer } from "./server-orphan.ts";
import { movePort } from "./port-assign.ts";
import { findFreePort, isPortInUse, type PortInUse } from "./ports.ts";
import { probeHealth, type HealthProbe } from "./probes.ts";
import { realProcessOps, type ProcessOps } from "./proc.ts";
import { clearServerPid, readServerPid, RedactedLog, serverLogPath, writeServerPid } from "./runtime.ts";
import { ServerActivity } from "./server-activity.ts";
import { realSpawn, withBunOnPath, type ChildHandle, type SpawnFn } from "./spawn.ts";
import { StartWaiters } from "./start-waiters.ts";
import { errorMessage } from "../core/errors.ts";
import { blockedDocsFolder, blockedDocsFolderMessage } from "./blocked-docs-folder.ts";
import { AddressGate, DEFAULT_TIMING, portConflictMessage, portConflictSaid, readAdminToken, readStoredApiKey, saidMessage, startSaid, type ServerDeps, type ServerTiming } from "./server-options.ts";

export { realSpawn, type ChildHandle, type SpawnFn } from "./spawn.ts";
export type ServerState = EngineStatus["server"]["state"];
export type { PortConflict };
export type ServerSnapshot = EngineStatus["server"];
export { DEFAULT_TIMING, portConflictMessage, readAdminToken, type ServerDeps, type ServerTiming } from "./server-options.ts";

export class GbrainServer {
  state: ServerState = "stopped";
  pid: number | null = null;
  version: string | null = null;
  lastError: string | null = null; lastErrorSaid: string | null = null; // English for logs and thrown errors; the screen's wording
  /** Documents folder the last server start could not write into. */
  private blockedFolder: string | null = null;
  startedAt: Date | null = null;
  conflict: PortConflict | null = null; private readonly address = new AddressGate();
  /** The server the user started that holds this brain (adopted or blocking); null when gbrain-dock runs its own. */
  external: ExternalServer | null = null;
  port: number;
  readonly log: RedactedLog;
  private readonly timing: ServerTiming;
  private readonly proc: ProcessOps;
  private readonly spawnFn: SpawnFn;
  private readonly health: (port: number) => Promise<HealthProbe>;
  private readonly locate: () => { bun: string; cli: string } | null;
  private readonly apiKey: () => Promise<string | null>;
  private readonly portInUse: PortInUse;
  private readonly freePort: (start: number, avoid: number[]) => Promise<number | null>;
  private readonly relocate: (conflict: PortConflict) => Promise<number | null>;
  private readonly brainHolder: NonNullable<ServerDeps["brainHolder"]>;
  private readonly startHold: NonNullable<ServerDeps["startHold"]>;
  /** True once this instance has spawned a server (a busy port may then be our own one still closing). */
  private hasLaunched = false;
  readonly activity = new ServerActivity();
  // The last gbrain child this instance spawned.
  private lastChild: { pid: number; port: number } | null = null;
  /** True while the server should be running (start called, stop/maintenance not). */
  private desired = false;
  private child: ChildHandle | null = null;
  // Bumped on every launch/stop so callbacks of an old child are ignored.
  private generation = 0;
  private failures = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private healthFails = 0;
  private lock: Promise<unknown> = Promise.resolve();
  private readonly waiters = new StartWaiters();

  constructor(private readonly ctx: Ctx, deps: ServerDeps = {}) {
    this.port = ctx.config.port;
    this.timing = { ...DEFAULT_TIMING, ...(deps.timing ?? {}) };
    this.proc = deps.proc ?? realProcessOps;
    this.spawnFn = deps.spawn ?? realSpawn;
    this.health = deps.health ?? ((port) => probeHealth(port, { host: ctx.config.bind }));
    this.locate = deps.locate ?? (() => makeGbrainRunner(ctx).locate());
    this.apiKey = deps.apiKey ?? (() => readStoredApiKey(ctx));
    this.portInUse = deps.portInUse ?? ((port) => isPortInUse(port, { host: ctx.config.bind }));
    this.freePort = deps.freePort ?? ((start, avoid) => findFreePort(start, avoid));
    this.relocate = deps.relocate ?? (async () => (await movePort(ctx, "port", { freePort: this.freePort, harnessCtx: deps.harnessCtx, shownBy: process.pid }))?.change.to ?? null);
    this.brainHolder = deps.brainHolder ?? (() => readBrainHolder(withSavedConfig(ctx), this.proc.isAlive));
    this.log = deps.log ?? new RedactedLog(serverLogPath(ctx));
    this.startHold = deps.startHold ?? (() => null);
  }

  private onOutput(source: string, text: string): void {
    this.activity.noteOutput(text, this.ctx.now().getTime());
    this.log.write(source, text);
    this.blockedFolder = blockedDocsFolder(text) ?? this.blockedFolder;
  }

  lastActivityAt = (): number | null => this.activity.lastActivityAt(this.startedAt?.getTime() ?? null);

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn, fn);
    // The caller sees the rejection through `next`; the chain only keeps the order.
    this.lock = next.catch(() => {});
    return next;
  }

  snapshot(): ServerSnapshot {
    return { state: this.state, pid: this.pid, port: this.port, version: this.version, lastError: this.lastError, lastErrorSaid: this.lastErrorSaid, conflict: this.conflict, external: this.external, addressNotice: this.address.notice };
  }

  /** The port conflict on the gbrain port, or null when the port is free. */
  async detectConflict(): Promise<PortConflict | null> {
    const deadline = Date.now() + (this.hasLaunched ? this.timing.portRecheckMs : 0);
    const ownDeadline = Date.now() + this.timing.startTimeoutMs;
    for (;;) {
      const probe = await this.health(this.port);
      const isBusy = probe.answered || (await this.portInUse(this.port));
      if (!isBusy) return null;
      if (this.isOwnServerOnPort()) {
        // Our own gbrain is still closing (slow restart): wait for it and never move the port; spawn retries if it lingers.
        if (Date.now() >= ownDeadline) return null;
      } else if (Date.now() >= deadline) {
        const suggestedPort = await this.freePort(this.port + 1, [this.ctx.config.uiPort]);
        return { port: this.port, holder: probe.ok ? "gbrain" : "other", holderVersion: probe.version, suggestedPort, fix: `gbrain-dock config --set port=${suggestedPort ?? "<free port>"} --apply` };
      }
      await Bun.sleep(Math.min(500, this.timing.portRecheckMs));
    }
  }

  /** True when a gbrain child of this gbrain-dock (this run or the pid file) is alive on the current port. */
  private isOwnServerOnPort(): boolean {
    const record = readServerPid(this.ctx);
    return [this.lastChild, record].some((own) => !!own && own.port === this.port && this.proc.isAlive(own.pid));
  }

  /** The latest start: its number, and why it ended for good (null while it may still come up). */
  startOutcome = (): { attempt: number; givenUp: string | null } => this.waiters.outcome();

  /** Resolve once the server answers /health; reject as soon as the start is given up, else after timeoutMs. */
  waitHealthy(timeoutMs: number): Promise<void> {
    return this.state === "running" ? Promise.resolve() : this.waiters.wait(timeoutMs, () => this.lastError);
  }

  cleanupOrphan = (): Promise<{ killed: number | null; note: string | null }> => killOrphanServer(this.ctx, this.proc, this.port, this.log);

  start(): Promise<void> {
    return this.serial(async () => {
      this.desired = true;
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }
      await this.launch();
    });
  }

  stop(opts: { maintenance?: boolean } = {}): Promise<void> {
    if (opts.maintenance && this.external?.mode === "adopted") return Promise.reject(maintenanceRefusal(this.external));
    // Invalidate a launch in progress right away so it does not hold the lock until its health deadline.
    this.desired = false;
    this.generation++;
    this.waiters.reset();
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.stopHealthLoop();
    return this.serial(async () => {
      this.desired = false;
      this.stopHealthLoop();
      await this.killChild();
      this.state = opts.maintenance ? "maintenance" : "stopped";
      this.activity.setNotice(opts.maintenance === true, this.ctx.config.bind, this.port);
      this.conflict = null;
      this.external = null;
      this.version = null;
      this.startedAt = null;
    });
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  private async killChild(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (child) {
      await this.proc.killTree(child.pid);
      await Promise.race([child.exited.catch(() => 0), Bun.sleep(10_000)]);
      this.log.write("gbrain-dock", `stopped gbrain server pid ${child.pid}`);
    }
    this.pid = null;
    clearServerPid(this.ctx);
  }

  private async launch(): Promise<void> {
    if (this.child && this.proc.isAlive(this.child.pid)) return;
    this.activity.setNotice(false, this.ctx.config.bind, this.port);
    const launchGeneration = ++this.generation;
    this.waiters.begin();
    this.state = "starting";
    [this.version, this.conflict] = [null, null];

    if (await this.yieldToExternalServer(launchGeneration)) return;
    const addressHold = await this.address.check(this.ctx, (line) => this.log.write("gbrain-dock", line));
    if (launchGeneration !== this.generation) return;
    // The user's own gbrain, not yet released for gbrain-dock's server: nothing is spawned, so nothing connects to the brain
    const holdReason = this.startHold() ?? addressHold;
    if (holdReason) {
      [this.desired, this.state, this.lastError, this.lastErrorSaid] = [false, "stopped", holdReason instanceof Error ? holdReason.message : null, holdReason instanceof Error ? saidMessage(holdReason) : null];
      this.log.write("gbrain-dock", `gbrain server not started: ${holdReason instanceof Error ? holdReason.message : holdReason}`);
      return this.waiters.giveUp(this.lastError ?? String(holdReason));
    }
    const conflict = await this.resolvePortConflict(launchGeneration);
    if (conflict === "stale") return;
    if (conflict) {
      this.conflict = conflict;
      // Retrying cannot free a port another program holds: stay failed until a restart or a port change.
      this.fail(launchGeneration, portConflictMessage(conflict), { retry: false, said: portConflictSaid(conflict) });
      return;
    }
    const child = await this.spawnServer(launchGeneration);
    if (!child) return;
    this.watchExit(launchGeneration, child);
    await this.waitUntilHealthy(launchGeneration, child);
  }

  /** True when a server the user started holds the brain: it is used as is (our port) or reported, never replaced by a second one. */
  private async yieldToExternalServer(launchGeneration: number): Promise<boolean> {
    const ownPids = [process.pid, this.child?.pid, this.lastChild?.pid, readServerPid(this.ctx)?.pid].filter((pid): pid is number => typeof pid === "number");
    const outcome = await checkExternalServer({ holder: await this.brainHolder(ownPids), ownPids, port: this.port, health: () => this.health(this.port) });
    if (launchGeneration !== this.generation) return true;
    this.external = outcome.action === "spawn" ? null : outcome.external;
    if (outcome.action === "spawn") return false;
    if (outcome.action === "block") {
      // Retrying cannot free the brain: stay failed until the user's server stops and gbrain-dock restarts.
      this.fail(launchGeneration, outcome.message, { retry: false, said: externalServerSaid(outcome.external) });
      return true;
    }
    this.log.write("gbrain-dock", `using the gbrain server you started (pid ${outcome.external.pid}) on port ${this.port}; it is left running and no second server is started`);
    this.markHealthy(outcome.version);
    return true;
  }

  /** The conflict left after trying to move off a taken port; "stale" when a newer launch or stop took over. */
  private async resolvePortConflict(launchGeneration: number): Promise<PortConflict | null | "stale"> {
    let conflict = await this.detectConflict();
    if (launchGeneration !== this.generation) return "stale";
    if (conflict) {
      // Another program holds the port: move to a free one instead of stopping it.
      const moved = await this.relocateFrom(conflict);
      if (launchGeneration !== this.generation) return "stale";
      if (moved !== null) conflict = await this.detectConflict();
      if (launchGeneration !== this.generation) return "stale";
    }
    return conflict;
  }

  /** Spawns gbrain serve and records it; null after reporting why it could not start. */
  private async spawnServer(launchGeneration: number): Promise<ChildHandle | null> {
    const where = this.locate();
    if (!where) {
      this.fail(launchGeneration, "gbrain is not installed yet (setup installs it: gbrain-dock setup --install --apply)", { retry: false, asStopped: true, said: startSaid("notInstalled") }); // not a failure: the install flow starts the server
      return null;
    }
    const key = await this.apiKey();
    const saved = withSavedConfig(this.ctx);
    const admin = readAdminToken(saved.config.gbrain.adminTokenFile);
    if (admin.error) this.log.write("gbrain-dock", admin.error);
    this.log.setKnownSecrets([key, admin.token, databasePassword(saved)]);
    this.log.rotateIfLarge();
    const extra: Record<string, string> = {};
    Object.assign(extra, gbrainLlmEnv(saved.config, key));
    if (admin.token) extra.GBRAIN_ADMIN_BOOTSTRAP_TOKEN = admin.token;
    const env = withBunOnPath(gbrainEnv(saved, extra), where.bun);
    const cmd = [where.bun, where.cli, "serve", "--http", "--port", String(this.port), "--bind", this.ctx.config.bind, "--suppress-bootstrap-token"];
    let child: ChildHandle;
    this.blockedFolder = null;
    try {
      mkdirSync(saved.gbrainHome, { recursive: true });
      child = this.spawnFn(cmd, { env, cwd: saved.gbrainHome, onOutput: (source, text) => this.onOutput(source, text) });
    } catch (e) {
      // fail() records the reason and schedules the retry like any other crash.
      this.fail(launchGeneration, `spawn failed: ${errorMessage(e)}`, { said: startSaid("spawnFailed", { error: errorMessage(e) }) });
      return null;
    }
    this.child = child;
    this.hasLaunched = true;
    this.lastChild = { pid: child.pid, port: this.port };
    this.pid = child.pid;
    this.startedAt = this.ctx.now();
    writeServerPid(this.ctx, { pid: child.pid, port: this.port, startedAt: this.startedAt.toISOString() });
    this.log.write("gbrain-dock", `started gbrain server pid ${child.pid} on ${this.ctx.config.bind}:${this.port}`);
    return child;
  }

  private watchExit(launchGeneration: number, child: ChildHandle): void {
    child.exited.then((code) => {
      if (launchGeneration !== this.generation || this.child !== child) return;
      this.child = null;
      this.pid = null;
      clearServerPid(this.ctx);
      this.stopHealthLoop();
      this.fail(launchGeneration, this.blockedFolder ? blockedDocsFolderMessage(this.blockedFolder) : `gbrain server exited with code ${code}`, this.blockedFolder ? {} : { said: startSaid("exited", { code }) });
    });
  }

  private async waitUntilHealthy(launchGeneration: number, child: ChildHandle): Promise<void> {
    const deadline = Date.now() + this.timing.startTimeoutMs;
    while (Date.now() < deadline) {
      if (launchGeneration !== this.generation || this.child !== child) return;
      const probe = await this.health(this.port);
      if (probe.ok || probe.isBrainMissing) { // brainless server is up, it opens a brain by itself later
        if (launchGeneration !== this.generation) return;
        this.markHealthy(probe.version);
        return;
      }
      await Bun.sleep(Math.min(500, this.timing.healthIntervalMs));
    }
    if (launchGeneration !== this.generation || this.child !== child) return;
    await this.killChild();
    this.fail(launchGeneration, `gbrain server did not answer /health within ${Math.round(this.timing.startTimeoutMs / 1000)}s`, { said: startSaid("noHealth", { seconds: Math.round(this.timing.startTimeoutMs / 1000) }) });
  }

  private async relocateFrom(conflict: PortConflict): Promise<number | null> {
    let moved: number | null;
    try {
      moved = await this.relocate(conflict);
    } catch (e) {
      // Logged; null means not moved, so the port conflict is reported as is.
      this.log.write("gbrain-dock", `could not move the gbrain port: ${errorMessage(e)}`);
      return null;
    }
    if (moved === null || moved === this.port) return null;
    this.log.write("gbrain-dock", `port ${this.port} is used by ${conflict.holder === "gbrain" ? "another gbrain server" : "another program"}; moved the gbrain server to port ${moved}`);
    this.port = moved;
    return moved;
  }

  private markHealthy(version: string | null): void {
    this.state = "running";
    this.version = version;
    this.lastError = this.lastErrorSaid = null;
    this.healthFails = 0;
    const stableGen = this.generation;
    setTimeout(() => {
      if (stableGen === this.generation && this.state === "running") this.failures = 0;
    }, this.timing.stableMs).unref?.();
    this.startHealthLoop();
    this.waiters.answered();
  }

  private startHealthLoop(): void {
    this.stopHealthLoop();
    const loopGeneration = this.generation;
    this.healthTimer = setInterval(async () => {
      if (loopGeneration !== this.generation || this.state !== "running") return;
      const probe = await this.health(this.port);
      if (loopGeneration !== this.generation || this.state !== "running") return;
      if (probe.ok || probe.isBrainMissing) {
        this.healthFails = 0;
        this.version = probe.version;
        return;
      }
      this.healthFails++;
      if (this.healthFails >= this.timing.failThreshold) {
        this.log.write("gbrain-dock", `gbrain server failed ${this.healthFails} health checks; restarting`);
        this.stopHealthLoop();
        void this.serial(async () => {
          if (loopGeneration !== this.generation) return;
          this.generation++;
          await this.killChild();
          this.fail(this.generation, "gbrain server stopped answering /health", { said: startSaid("stoppedAnswering") });
        });
      }
    }, this.timing.healthIntervalMs);
  }

  private stopHealthLoop(): void {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
  }

  private fail(failedGeneration: number, message: string, opts: { retry?: boolean; asStopped?: boolean; said?: string } = {}): void {
    if (failedGeneration !== this.generation) return;
    this.state = opts.asStopped ? "stopped" : "failed";
    [this.lastError, this.lastErrorSaid] = [message, opts.said ?? null];
    this.version = null;
    this.log.write("gbrain-dock", message);
    if (opts.retry === false) return this.waiters.giveUp(message);
    if (!this.desired) return;
    const delay = Math.min(this.timing.backoffBaseMs * 2 ** this.failures, this.timing.backoffMaxMs);
    this.failures++;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.desired || failedGeneration !== this.generation) return;
      void this.serial(() => this.launch());
    }, delay);
  }
}
