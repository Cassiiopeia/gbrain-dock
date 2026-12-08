// Health watch for the dashboard: every few minutes it runs each flow step's check (bun, gbrain, brain, Ollama, model,
// server, harness connections, sign-in start) and, when something is missing or dead, starts the install flow as a
// repair. Things the user turned off are never brought back (the harness and autostart checks pass for them).
// A repair that fails (or ends partial, without Ollama or the embedding model) is not retried automatically for
// repairBackoffMs; the dashboard's button repairs at any time. Once Ollama and the model work again after being seen
// broken, onEmbeddingRestored runs once so the chunks written meanwhile get their embeddings.

import { errorMessage } from "../core/errors.ts";
import type { OnboardingFlow } from "./flow.ts";
import type { FlowTask, HealthItem, HealthView } from "./types.ts";
import { language, m } from "../core/i18n.ts";

export interface HealthWatchOptions {
  tasks: FlowTask[];
  flow: OnboardingFlow;
  hasApiKey: () => boolean;
  /** 0 turns the periodic check off (tests); the manual check still works. */
  tickMs?: number;
  repairBackoffMs?: number;
  /** Whether a failed check starts a repair on its own (default true). */
  autoRepair?: boolean;
  /** Embedding works again after being seen broken: queue `gbrain embed --stale` (throw to retry on the next check). */
  onEmbeddingRestored?: () => void;
  now?: () => Date;
  log?: (line: string) => void;
}

/** Steps the semantic search needs; without them gbrain answers with keyword search only. */
const EMBEDDING_STEPS: ReadonlySet<string> = new Set(["ollama", "ollama-model"]);

export const DEFAULT_WATCH_TICK_MS = 5 * 60_000;
export const DEFAULT_REPAIR_BACKOFF_MS = 30 * 60_000;

export class HealthWatch {
  private state: HealthView = { checkedAt: null, items: [], ok: true, lastRepairAt: null, repairHeld: null };
  private timer: ReturnType<typeof setInterval> | null = null;
  private checking: Promise<HealthView> | null = null;
  private lastRepairFailedAt: number | null = null;
  private isEmbeddingDown = false;
  private checkedLanguage = language();
  private readonly now: () => Date;
  private readonly log: (line: string) => void;

  constructor(private readonly opts: HealthWatchOptions) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => {});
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
  }

  view(): HealthView {
    // Results are texts in the language of their run: after a language change, check again in the background.
    if (this.state.checkedAt && this.checkedLanguage !== language() && !this.checking) void this.check();
    return structuredClone(this.state);
  }

  /** Runs every check once (concurrent calls share the run); with repair, a failed check starts the flow. */
  check(opts: { repair?: boolean } = {}): Promise<HealthView> {
    if (!this.checking) this.checking = this.runChecks().finally(() => (this.checking = null));
    return this.checking.then((view) => {
      if (opts.repair && !view.ok) this.autoRepair(view);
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
    const hasKey = this.opts.hasApiKey();
    items.push({ id: "api-key", label: m("watch.apiKey"), ok: hasKey, detail: hasKey ? m("watch.stored") : m("watch.notStored") });
    for (const task of this.opts.tasks) {
      if (!task.check) continue;
      try {
        const result = await task.check();
        items.push({ id: task.id, label: task.label, ok: result.ok, detail: result.detail });
      } catch (e) {
        // A check that throws counts as a failed check; the message says why.
        items.push({ id: task.id, label: task.label, ok: false, detail: errorMessage(e) });
      }
    }
    Object.assign(this.state, { checkedAt: this.now().toISOString(), items, ok: items.every((item) => item.ok) });
    this.trackEmbedding(items);
    return this.view();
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
    if (this.opts.flow.isRunning || !this.opts.hasApiKey()) return;
    const backoff = this.opts.repairBackoffMs ?? DEFAULT_REPAIR_BACKOFF_MS;
    if (this.lastRepairFailedAt !== null && this.now().getTime() - this.lastRepairFailedAt < backoff) {
      this.state.repairHeld = `${m("watch.01", { toISOString: new Date(this.lastRepairFailedAt + backoff).toISOString() })}`;
      return;
    }
    const broken = view.items.filter((item) => !item.ok).map((item) => item.id);
    this.startRepair(`automatic repair: ${broken.join(", ")}`);
  }

  private startRepair(reason: string): void {
    if (this.opts.flow.isRunning) return;
    this.log(reason);
    this.state.lastRepairAt = this.now().toISOString();
    this.state.repairHeld = null;
    const { done } = this.opts.flow.start({ trigger: "repair" });
    void done.then((final) => {
      if (final.status === "done") this.lastRepairFailedAt = null;
    });
  }
}
