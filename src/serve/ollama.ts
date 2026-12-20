// Supervisor for the local Ollama embedding server (`ollama serve`).
// An Ollama that already answers config.ollama.url is used as is and never touched. gbrain-dock only kills the
// Ollama it started itself (pid recorded in <stateDir>/run/ollama.pid); nothing searches processes by name.
// Types are in ollama-types.ts, the pid file in ollama-pid.ts and URL helpers in ollama-url.ts.

import { managesOllama } from "../core/config.ts";
import { dirname } from "node:path";
import { findOllamaExe } from "../commands/setup-brain.ts";
import { hostPlatform } from "../core/platform.ts";
import type { OllamaStatus } from "../core/contract.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { probeOllama, type FetchLike } from "./probes.ts";
import { realProcessOps, type ProcessOps } from "./proc.ts";
import { RedactedLog } from "./runtime.ts";
import { throttleProcessTree } from "../core/process-priority.ts";
import { realSpawn, type ChildHandle, type SpawnFn } from "./spawn.ts";
import { findFreePort, isPortInUse, type PortInUse } from "./ports.ts";
import { DEFAULT_OLLAMA_TIMING, type OllamaDeps, type OllamaSnapshot, type OllamaState, type OllamaTiming } from "./ollama-types.ts";
import { clearOllamaPid, isOllamaServe, ollamaLogPath, readOllamaPid, writeOllamaPid } from "./ollama-pid.ts";
import { isOllamaModelInstalled, ollamaHostFromUrl, saveOllamaUrl } from "./ollama-url.ts";

export * from "./ollama-types.ts";
export * from "./ollama-url.ts";
export { isOllamaServe, ollamaLogPath, ollamaPidPath, readOllamaPid, type OllamaPidRecord } from "./ollama-pid.ts";

export class OllamaService {
  state: OllamaState = "stopped";
  pid: number | null = null;
  version: string | null = null;
  lastError: string | null = null;

  readonly log: RedactedLog;
  private readonly timing: OllamaTiming;
  private readonly proc: ProcessOps;
  private readonly spawnFn: SpawnFn;
  private readonly fetchImpl: FetchLike;
  private readonly locate: () => string | null;
  private readonly portInUse: PortInUse;
  private readonly freePort: (start: number, avoid: number[]) => Promise<number | null>;

  /** True while Ollama should be available (start called, stop not). */
  private desired = false;
  private userStopped = false;
  private readonly onMoved: (url: string) => void;
  private child: ChildHandle | null = null;
  /** Bumped on every launch/stop so callbacks of an old child or loop are ignored. */
  private generation = 0;
  private failures = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private healthFails = 0;
  private lock: Promise<unknown> = Promise.resolve();
  private readyListeners: (() => void)[] = [];

  constructor(private readonly ctx: Ctx, deps: OllamaDeps = {}) {
    this.timing = { ...DEFAULT_OLLAMA_TIMING, ...(deps.timing ?? {}) };
    this.proc = deps.proc ?? realProcessOps;
    this.spawnFn = deps.spawn ?? realSpawn;
    this.fetchImpl = deps.fetch ?? fetch;
    this.locate = deps.locate ?? (() => findOllamaExe(ctx));
    this.portInUse = deps.portInUse ?? ((port) => isPortInUse(port));
    this.freePort = deps.freePort ?? ((start, avoid) => findFreePort(start, avoid));
    this.log = deps.log ?? new RedactedLog(ollamaLogPath(ctx));
    this.onMoved = deps.onMoved ?? (() => {});
  }

  private get url(): string {
    return this.ctx.config.ollama.url.replace(/\/+$/, "");
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn, fn);
    // The caller sees the rejection through `next`; the chain only keeps the order.
    this.lock = next.catch(() => {});
    return next;
  }

  /**
   * The configured port is held by a program that is not Ollama (no /api/version answer): move gbrain-dock's own Ollama to a
   * free port and save it for this PC, in gbrain-dock's config.json and in gbrain's provider_base_urls.ollama, so every gbrain
   * process embeds through the same address. An Ollama on the port is reused instead (handled before this).
   */
  private async movePortIfTaken(): Promise<{ error: string | null }> {
    let parsed: URL;
    try {
      parsed = new URL(this.url);
    } catch {
      // ollamaHostFromUrl falls back to the default address for an unparsable URL; nothing to move.
      return { error: null };
    }
    const port = Number(parsed.port || 80);
    if (!(await this.portInUse(port))) return { error: null };
    const free = await this.freePort(port + 1, [this.ctx.config.port, this.ctx.config.uiPort]);
    if (!free) return { error: `port ${port} is used by another program (not Ollama) and no free port was found for Ollama` };
    parsed.port = String(free);
    const url = parsed.toString().replace(/\/+$/, "");
    saveOllamaUrl(this.ctx, url);
    this.log.write("gbrain-dock", `port ${port} is used by another program (not Ollama); Ollama moves to ${url} (saved in config.json and gbrain's provider_base_urls.ollama)`);
    this.onMoved(url);
    return { error: null };
  }

  snapshot(): OllamaSnapshot {
    return { state: this.state, pid: this.pid, lastError: this.lastError, userStopped: this.userStopped };
  }

  /** GET <url>/api/version: the version string, or null when nothing (or not Ollama) answers. */
  async probeVersion(): Promise<string | null> {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), this.timing.probeTimeoutMs);
    try {
      const response = await this.fetchImpl(`${this.url}/api/version`, { signal: ac.signal });
      if (!response.ok) return null;
      const body = (await response.json()) as { version?: unknown };
      return typeof body?.version === "string" ? body.version : "unknown";
    } catch {
      // Refused, timed out or not JSON: Ollama is not answering.
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async status(): Promise<OllamaStatus> {
    const model = this.ctx.config.ollama.embeddingModel;
    const version = await this.probeVersion();
    const tags = version !== null ? await probeOllama(this.url, model, { fetch: this.fetchImpl, timeoutMs: this.timing.probeTimeoutMs }) : null;
    let state = this.state;
    if (version !== null && !this.ownsLiveChild()) state = "external";
    else if (version === null && state === "external") state = this.desired ? "starting" : "stopped";
    return {
      managed: managesOllama(this.ctx.config),
      state,
      pid: this.pid,
      url: this.url,
      version,
      model,
      modelInstalled: tags ? isOllamaModelInstalled(tags.models, model) : false,
      lastError: this.lastError,
    };
  }

  /** Resolve once Ollama answers (own or external), or reject after timeoutMs. */
  waitReady(timeoutMs: number): Promise<void> {
    if (this.state === "running" || this.state === "external") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.readyListeners = this.readyListeners.filter((listener) => listener !== done);
        reject(new Error(`Ollama did not answer within ${Math.round(timeoutMs / 1000)}s${this.lastError ? `: ${this.lastError}` : ""}`));
      }, timeoutMs);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      this.readyListeners.push(done);
    });
  }

  /** Kill an Ollama left behind by an earlier gbrain-dock run, only if our pid file names it and it still is `ollama serve`. */
  async cleanupOrphan(): Promise<{ killed: number | null; note: string | null }> {
    const record = readOllamaPid(this.ctx);
    if (!record) return { killed: null, note: null };
    if (this.child && this.child.pid === record.pid) return { killed: null, note: null };
    if (!this.proc.isAlive(record.pid)) {
      clearOllamaPid(this.ctx);
      return { killed: null, note: `stale pid file (pid ${record.pid} is gone)` };
    }
    const cmdline = await this.proc.commandLine(record.pid);
    if (!isOllamaServe(cmdline)) {
      clearOllamaPid(this.ctx);
      return { killed: null, note: `pid ${record.pid} from the pid file is not ollama serve; left untouched` };
    }
    await this.proc.killTree(record.pid);
    clearOllamaPid(this.ctx);
    this.log.write("gbrain-dock", `killed orphaned ollama serve pid ${record.pid}`);
    return { killed: record.pid, note: null };
  }

  start(): Promise<void> {
    return this.serial(async () => {
      // Settings can install Ollama or change the model after the supervisor starts.
      const saved = withSavedConfig(this.ctx);
      this.ctx.config.ollama = saved.config.ollama;
      this.ctx.config.paths.ollama = saved.config.paths.ollama;
      this.ctx.config.ai.isEmbeddingEnabled = saved.config.ai.isEmbeddingEnabled;
      this.desired = true;
      this.userStopped = false;
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }
      await this.launch();
    });
  }

  /** Stop the Ollama gbrain-dock started. An external Ollama is left running. byUser keeps the health watch from restarting it. */
  stop(opts: { byUser?: boolean } = {}): Promise<void> {
    this.userStopped = opts.byUser === true;
    // Invalidate a launch in progress right away so it does not hold the lock until its start deadline.
    this.desired = false;
    this.generation++;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.stopHealthLoop();
    return this.serial(async () => {
      this.desired = false;
      this.stopHealthLoop();
      await this.killChild();
      this.state = "stopped";
      this.version = null;
    });
  }

  private ownsLiveChild(): boolean {
    return !!this.child && this.proc.isAlive(this.child.pid);
  }

  private async killChild(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (child) {
      await this.proc.killTree(child.pid);
      await Promise.race([child.exited.catch(() => 0), Bun.sleep(10_000)]);
      this.log.write("gbrain-dock", `stopped ollama serve pid ${child.pid}`);
      clearOllamaPid(this.ctx);
    }
    this.pid = null;
  }

  private async launch(): Promise<void> {
    if (this.ownsLiveChild()) return;
    const launchGeneration = ++this.generation;
    this.state = "starting";
    this.version = null;

    await this.cleanupOrphan();
    if (launchGeneration !== this.generation) return;

    const existing = await this.probeVersion();
    if (launchGeneration !== this.generation) return;
    if (existing !== null) {
      this.log.write("gbrain-dock", `Ollama already answers ${this.url} (${existing}); using it without starting another`);
      this.markReady("external", existing);
      return;
    }

    const exe = this.locate();
    if (!exe) {
      const configured = this.ctx.config.paths.ollama;
      this.fail(
        launchGeneration,
        configured
          ? `${hostPlatform.ollamaExe} not found at paths.ollama (${configured}); fix the path (gbrain-dock config --set paths.ollama=<path>) or install Ollama`
          : hostPlatform.isWindows
            ? `ollama.exe not found (not in paths.ollama, %LOCALAPPDATA%\\Programs\\Ollama or PATH); install Ollama or set paths.ollama`
            : `ollama not found (not in paths.ollama, ${hostPlatform.ollamaDir(this.ctx)}, /Applications/Ollama.app, /usr/local/bin, /opt/homebrew/bin or PATH); install Ollama or set paths.ollama`,
      );
      return;
    }

    const moved = await this.movePortIfTaken();
    if (launchGeneration !== this.generation) return;
    if (moved.error) {
      this.fail(launchGeneration, moved.error);
      return;
    }

    this.log.rotateIfLarge();
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(this.ctx.env)) if (value !== undefined) env[name] = value;
    env.OLLAMA_HOST = ollamaHostFromUrl(this.url);
    if (this.ctx.config.ollama.modelsDir) env.OLLAMA_MODELS = this.ctx.config.ollama.modelsDir;
    // A GPU driver that crashes the embedding model (Vulkan on a small card) is left out; embeddinggemma is light enough for the CPU.
    if (this.ctx.config.ollama.cpuOnly) Object.assign(env, { CUDA_VISIBLE_DEVICES: "-1", HIP_VISIBLE_DEVICES: "-1", GGML_VK_VISIBLE_DEVICES: "-1", OLLAMA_LLM_LIBRARY: "cpu" });
    // One embedding request at a time: parallel ones only compete for the same cores.
    env.OLLAMA_NUM_PARALLEL ??= "1";
    const cmd = [exe, "serve"];
    let child: ChildHandle;
    try {
      child = this.spawnFn(cmd, { env, cwd: dirname(exe), onOutput: (_source, text) => this.log.write("ollama", text) });
    } catch (e) {
      // fail() records the reason and schedules the retry like any other crash.
      this.fail(launchGeneration, `spawn of ${exe} failed: ${errorMessage(e)}`);
      return;
    }
    this.child = child;
    this.pid = child.pid;
    throttleProcessTree(child.pid);
    writeOllamaPid(this.ctx, { pid: child.pid, exe, startedAt: this.ctx.now().toISOString() });
    this.log.write("gbrain-dock", `started ollama serve pid ${child.pid} (OLLAMA_HOST=${env.OLLAMA_HOST}${env.OLLAMA_MODELS ? `, OLLAMA_MODELS=${env.OLLAMA_MODELS}` : ""})`);

    child.exited.then((code) => {
      if (launchGeneration !== this.generation || this.child !== child) return;
      this.child = null;
      this.pid = null;
      clearOllamaPid(this.ctx);
      this.stopHealthLoop();
      this.fail(launchGeneration, `ollama serve exited with code ${code}`);
    });

    const deadline = Date.now() + this.timing.startTimeoutMs;
    while (Date.now() < deadline) {
      if (launchGeneration !== this.generation || this.child !== child) return;
      const version = await this.probeVersion();
      if (version !== null) {
        if (launchGeneration !== this.generation || this.child !== child) return;
        this.markReady("running", version);
        return;
      }
      await Bun.sleep(Math.min(500, this.timing.healthIntervalMs));
    }
    if (launchGeneration !== this.generation || this.child !== child) return;
    await this.killChild();
    this.fail(launchGeneration, `ollama serve did not answer ${this.url}/api/version within ${Math.round(this.timing.startTimeoutMs / 1000)}s`);
  }

  private markReady(state: "running" | "external", version: string): void {
    this.state = state;
    this.version = version;
    this.lastError = null;
    this.healthFails = 0;
    const stableGen = this.generation;
    setTimeout(() => {
      if (stableGen === this.generation && this.state === state) this.failures = 0;
    }, this.timing.stableMs).unref?.();
    this.startHealthLoop();
    const listeners = this.readyListeners;
    this.readyListeners = [];
    for (const listener of listeners) listener();
  }

  private startHealthLoop(): void {
    this.stopHealthLoop();
    const loopGeneration = this.generation;
    this.healthTimer = setInterval(async () => {
      if (loopGeneration !== this.generation || (this.state !== "running" && this.state !== "external")) return;
      const version = await this.probeVersion();
      if (loopGeneration !== this.generation || (this.state !== "running" && this.state !== "external")) return;
      // Only the Ollama gbrain-dock started is throttled; an Ollama the user runs themselves is left alone.
      if (this.state === "running" && this.pid !== null) throttleProcessTree(this.pid);
      if (version !== null) {
        this.healthFails = 0;
        this.version = version;
        return;
      }
      this.healthFails++;
      if (this.healthFails >= this.timing.failThreshold) {
        const owned = this.state === "running";
        this.log.write("gbrain-dock", `Ollama failed ${this.healthFails} checks of ${this.url}/api/version; ${owned ? "restarting" : "starting our own"}`);
        this.stopHealthLoop();
        void this.serial(async () => {
          if (loopGeneration !== this.generation) return;
          this.generation++;
          await this.killChild();
          this.fail(this.generation, owned ? "ollama serve stopped answering /api/version" : "the external Ollama stopped answering /api/version");
        });
      }
    }, this.timing.healthIntervalMs);
  }

  private stopHealthLoop(): void {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
  }

  private fail(failedGeneration: number, message: string): void {
    if (failedGeneration !== this.generation) return;
    this.state = "failed";
    this.lastError = message;
    this.version = null;
    this.log.write("gbrain-dock", message);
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
