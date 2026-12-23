// When a running job will end, from the speed it showed so far, and how that progress reads.

import type { MaintenanceStep } from "../core/contract.ts";
import { language, m } from "../core/i18n.ts";

/** The estimate waits for this much data so a slow start does not give a wild guess. */
const MINIMUM_SECONDS_OF_DATA = 60;
const MILLISECONDS_PER_SECOND = 1000;

export interface ProgressSample {
  /** Epoch milliseconds of the report. */
  at: number;
  done: number;
}

/** Finish time as an ISO string, or null while there is too little data or no speed yet. */
export function estimateFinishAt(first: ProgressSample, latest: ProgressSample, total: number): string | null {
  const seconds = (latest.at - first.at) / MILLISECONDS_PER_SECOND;
  if (seconds < MINIMUM_SECONDS_OF_DATA || latest.done <= first.done) return null;
  const speedPerSecond = (latest.done - first.done) / seconds;
  return new Date(latest.at + ((total - latest.done) / speedPerSecond) * MILLISECONDS_PER_SECOND).toISOString();
}

export function progressText(progress: { done: number; total: number; etaAt?: string }): string {
  const pct = progress.total ? Math.floor((progress.done / progress.total) * 100) : 0;
  const base = m("runner.progress", { done: progress.done.toLocaleString("en-US"), total: progress.total.toLocaleString("en-US"), pct });
  if (!progress.etaAt) return base;
  const clock = new Date(progress.etaAt).toLocaleTimeString(language(), { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${base} · ${m("runner.eta", { clock })}`;
}

/** gbrain embed prints "[embed.pages] done/total (pct%)" while it works; the step shows the latest as its detail. */
export function embedProgress(step: MaintenanceStep, now: () => Date): (text: string) => void {
  let tail = "";
  let first: { at: number; done: number } | null = null;
  return (text) => {
    tail = (tail + text).slice(-400);
    const found = [...tail.matchAll(/\[embed\.pages\] (\d+)\/(\d+) \((\d+)%\)/g)].pop();
    if (found) {
      const done = Number(found[1]);
      const total = Number(found[2]);
      const at = now().getTime();
      first ??= { at, done };
      const etaAt = estimateFinishAt(first, { at, done }, total);
      step.progress = { done, total, ...(etaAt ? { etaAt } : {}) };
      step.detail = progressText(step.progress);
    }
  };
}
