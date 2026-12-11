// Session summaries between the scheduled runs: once shortly after gbrain-dock starts and then every few minutes. Only the
// summarize step runs, which keeps the gbrain server up (import and embed are the steps that stop it). Sessions whose
// text did not change since their last summary are skipped, so an idle PC costs one cheap pass.

import type { AppConfig } from "../core/config.ts";

type SummarizeSettings = Pick<AppConfig["summarize"], "enabled" | "onStart" | "everyMinutes">;

/** Delay before the first pass, so the server and the tools finish starting first. */
export const START_DELAY_MS = 90_000;
/** The shortest repeat interval; a smaller setting is raised to this. */
export const MIN_EVERY_MINUTES = 10;

export interface BackgroundSummaryDeps {
  settings: () => SummarizeSettings;
  /** True while a maintenance run is going. */
  isBusy: () => boolean;
  /** Starts the summarize step; may throw when a run started in between. */
  summarize: () => void;
  now?: () => number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
}

export class BackgroundSummaries {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private isFirstPass = true;

  constructor(private readonly deps: BackgroundSummaryDeps) {}

  /** Arms the first pass: after the start delay when onStart is on, else after the repeat interval. */
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.isFirstPass = true;
    const settings = this.deps.settings();
    this.arm(settings.enabled && settings.onStart ? START_DELAY_MS : this.intervalMs(settings));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) (this.deps.clearTimer ?? clearTimeout)(this.timer);
    this.timer = null;
  }

  private intervalMs(settings: SummarizeSettings): number {
    return Math.max(settings.everyMinutes, MIN_EVERY_MINUTES) * 60_000;
  }

  private arm(delayMs: number): void {
    this.timer = (this.deps.setTimer ?? setTimeout)(() => this.pass(), delayMs);
  }

  /** One pass, then the next one is armed from the settings of that moment. The timer keeps going while summaries are off, so turning them on later takes effect without a restart. */
  pass(): void {
    if (this.stopped) return;
    const settings = this.deps.settings();
    const isWanted = settings.enabled && (settings.everyMinutes > 0 || (this.isFirstPass && settings.onStart));
    this.isFirstPass = false;
    if (isWanted && !this.deps.isBusy()) {
      try {
        this.deps.summarize();
      } catch {
        // A run that started between the check and the call: the next pass tries again.
      }
    }
    this.arm(this.intervalMs(settings));
  }
}
