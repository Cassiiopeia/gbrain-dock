// Health watch for the dashboard: every few minutes it runs each flow step's check (bun, gbrain, brain, Ollama, model,
// server, harness connections, sign-in start). On a set-up dock a dead server or a stale connection is repaired on its own;
// installs, downloads and new AI tool connections wait for the person. Things turned off are never brought back.
// A failure counts only after two checks in a row (Steady), with another look after RECHECK_MS, so a busy moment neither
// flips the dashboard nor starts a repair.
// A repair that fails (or ends partial, without Ollama or the embedding model) is not retried automatically for
// repairBackoffMs; the dashboard's button repairs at any time. Once Ollama and the model work again after being seen
// broken, onEmbeddingRestored runs once so the chunks written meanwhile get their embeddings.

import { errorMessage } from "../core/errors.ts";
import type { OnboardingFlow } from "./flow.ts";
import { Steady } from "../serve/steady.ts";
import type { FlowTask, HealthItem, HealthView } from "./types.ts";
import { language, m } from "../core/i18n.ts";

export interface HealthWatchOptions {
  tasks: FlowTask[];
  flow: OnboardingFlow;
  hasApiKey?: () => boolean;
  /** False for a provider without a key (local model): the key row then says so instead of "stored". */
  needsApiKey?: () => boolean;
  /** 0 turns the periodic check off (tests); the manual check still works. */
  tickMs?: number;
  repairBackoffMs?: number;
  /** Whether a failed check starts a repair on its own (default true). */
  autoRepair?: boolean;
  /** False until a brain was set up here: nothing is repaired before the person installed something. */
  isSetUp?: () => boolean;
  /** Embedding works again after being seen broken: queue `gbrain embed --stale` (throw to retry on the next check). */
  onEmbeddingRestored?: () => void;
  /** Shared with the status route so both report an unconfirmed failure the same way (default: log through `log`). */
  steady?: Steady;
  now?: () => Date;
  log?: (line: string) => void;
}

/** Steps the semantic search needs; without them gbrain answers with keyword search only. */
const EMBEDDING_STEPS: ReadonlySet<string> = new Set(["ollama", "ollama-model"]);

export const DEFAULT_WATCH_TICK_MS = 5 * 60_000;
export const DEFAULT_REPAIR_BACKOFF_MS = 30 * 60_000;
/** Delay of the next look at a failing item, and how many of those a run of failures gets before the periodic tick alone takes over. */
const RECHECK_MS = 30_000;
const MAX_RECHECKS = 10;

export class HealthWatch {
  /** Both this watch and the status route report failures through it (see HealthWatchOptions.steady). */
  readonly steady: Steady;
  private state: HealthView = { checkedAt: null, items: [], ok: true, lastRepairAt: null, repairHeld: null };
  private timer: ReturnType<typeof setInterval> | null = null;
  private recheckTimer: ReturnType<typeof setTimeout> | undefined;
  private rechecks = 0;
  private hasHeldItem = false;
  private checking: Promise<HealthView> | null = null;
  private lastRepairFailedAt: number | null = null;
  /** When a held automatic repair may run again; the sentence is worded when asked. */
  private repairHeldUntil: number | null = null;
  private isEmbeddingDown = false;
  private checkedLanguage = language();
  private readonly now: () => Date;
  private readonly log: (line: string) => void;

  constructor(private readonly opts: HealthWatchOptions) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => {});
    this.steady = opts.steady ?? new Steady(this.log);
    // A finished run (repair, onboarding or gbrain-dock onboard) changes what is installed: check again so the card is current.
    opts.flow.onFinished((final) => {
      const isBroken = final.status === "failed" || final.status === "partial";
      this.lastRepairFailedAt = final.trigger === "repair" && isBroken ? this.now().getTime() : this.lastRepairFailedAt;
      if (final.steps.some((step) => EMBEDDING_STEPS.has(step.id) && step.status === "failed")) this.isEmbeddingDown = true;
      void this.check();
    });
  }

  start(): void {
    const tickMs = this.opts.tickMs ?? DEFAULT_WATCH_TICK_MS;
    if (tickMs <= 0 || this.timer) return;
    this.timer = setInterval(() => void this.check({ repair: this.opts.autoRepair !== false }), tickMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    clearTimeout(this.recheckTimer);
    this.recheckTimer = undefined;
  }

  view(): HealthView {
    // Checked again in the background after a language change (results are texts of their run) or when a step is outdated.
    const isStale = this.checkedLanguage !== language() || this.opts.tasks.some((task) => task.isOutdated?.());
    if (this.state.checkedAt && isStale && !this.checking) void this.check();
    const until = this.repairHeldUntil;
    const repairHeld = until === null ? null : m("watch.01", { time: new Date(until).toLocaleString(language(), { hour12: false }) });
    return structuredClone({ ...this.state, repairHeld });
  }

  /** Runs every check once (concurrent calls share the run); with repair, a confirmed failure starts the flow. */
  check(opts: { repair?: boolean } = {}): Promise<HealthView> {
    if (!this.checking) this.checking = this.runChecks().finally(() => (this.checking = null));
    return this.checking.then((view) => {
      if (opts.repair && !view.ok) this.autoRepair(view);
      this.scheduleRecheck(opts.repair === true);
      return this.view();
    });
  }

  /** The dashboard's Install/repair button: the whole flow, whatever the backoff says. */
  repair(): void {
    this.startRepair("manual repair");
  }

  private async runChecks(): Promise<HealthView> {
    this.checkedLanguage = language();
    const items: HealthItem[] = [];
    // The key is optional (only background summaries use a model), so this row is never a failure.
    const hasKey = this.opts.hasApiKey?.() ?? false;
    items.push({ id: "api-key", label: m("watch.apiKey"), ok: true, detail: !hasKey ? m("watch.notStored") : this.opts.needsApiKey?.() === false ? m("watch.notNeeded") : m("watch.stored") });
    let hasHeld = false;
    for (const task of this.opts.tasks) {
      if (!task.check || task.isAbsent?.()) continue;
      const started = performance.now();
      let checked: HealthItem;
      try {
        const result = await task.check();
        checked = { id: task.id, label: task.label, ok: result.ok, detail: result.detail, ...(result.isOffByUser ? { isOffByUser: true } : {}), ...(result.isConfigDamaged ? { isConfigDamaged: true } : {}) };
      } catch (e) {
        // A check that throws counts as a failed check; the message says why.
        checked = { id: task.id, label: task.label, ok: false, detail: errorMessage(e) };
      }
      // "Turned off" is no probe result: a failure right after it must not be shown as still turned off
      if (checked.isOffByUser) this.steady.forget(`check ${task.id}`);
      const settled = checked.isOffByUser ? { shown: checked, isHeld: false } : this.steady.hold(`check ${task.id}`, checked, checked.ok, checked.detail, Math.round(performance.now() - started));
      hasHeld ||= settled.isHeld;
      items.push(settled.shown);
    }
    this.hasHeldItem = hasHeld;
    Object.assign(this.state, { checkedAt: this.now().toISOString(), items, ok: items.every((item) => item.ok) });
    this.trackEmbedding(items);
    return this.view();
  }

  /** Looks again in RECHECK_MS while an item is failing or its failure is still unconfirmed (a few times; then only the tick looks). */
  private scheduleRecheck(isRepair: boolean): void {
    if (!this.hasHeldItem && this.state.ok) {
      this.rechecks = 0;
      return;
    }
    if (this.recheckTimer || this.rechecks >= MAX_RECHECKS || (this.opts.tickMs ?? DEFAULT_WATCH_TICK_MS) <= 0) return;
    this.rechecks += 1;
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = undefined;
      void this.check({ repair: isRepair });
    }, RECHECK_MS);
    this.recheckTimer.unref?.();
  }

  private trackEmbedding(items: HealthItem[]): void {
    const watched = items.filter((item) => EMBEDDING_STEPS.has(item.id));
    if (!watched.length) return;
    if (watched.some((item) => !item.ok)) {
      // Before the brain exists there is nothing to embed later (the first install is not a recovery).
      if (items.find((item) => item.id === "brain")?.ok !== false) this.isEmbeddingDown = true;
      return;
    }
    if (!this.isEmbeddingDown || !this.opts.onEmbeddingRestored) return;
    try {
      this.opts.onEmbeddingRestored();
      this.isEmbeddingDown = false;
      this.log("embedding works again: queued gbrain embed --stale for the chunks written meanwhile");
    } catch (e) {
      // Usually a maintenance run is going; the flag stays so the next check queues it.
      this.log(`embed --stale not queued yet: ${errorMessage(e)}`);
    }
  }

  private autoRepair(view: HealthView): void {
    if (this.opts.flow.isRunning || this.opts.isSetUp?.() === false) return;
    // Only what may run unasked; a broken install or download waits for the person
    const broken = view.items.filter((item) => !item.ok).map((item) => item.id);
    const repairable = this.opts.tasks.filter((task) => !task.isManualRepairOnly && broken.includes(task.id)).map((task) => task.id);
    if (!repairable.length) return;
    const backoff = this.opts.repairBackoffMs ?? DEFAULT_REPAIR_BACKOFF_MS;
    if (this.lastRepairFailedAt !== null && this.now().getTime() - this.lastRepairFailedAt < backoff) {
      this.repairHeldUntil = this.lastRepairFailedAt + backoff;
      return;
    }
    this.startRepair(`automatic repair: ${repairable.join(", ")}`, repairable);
  }

  private startRepair(reason: string, only?: FlowTask["id"][]): void {
    if (this.opts.flow.isRunning) return;
    this.log(reason);
    this.state.lastRepairAt = this.now().toISOString();
    this.repairHeldUntil = null;
    const { done } = this.opts.flow.start({ trigger: "repair", only });
    void done.then((final) => {
      if (final.status === "done") this.lastRepairFailedAt = null;
    });
  }
}
