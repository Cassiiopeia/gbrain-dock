// <stateDir>/metrics.jsonl: one sample per line, old ones dropped by metrics.keepDays. Also the limit check.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppConfig } from "../core/config.ts";
import type { MetricName, MetricSample, MetricsView } from "../core/contract-metrics.ts";

const DAY_MS = 86_400_000;
const GB = 1024 ** 3;
const MAX_POINTS = 200;

export const metricsPath = (stateDir: string) => join(stateDir, "metrics.jsonl");

export function readSamples(stateDir: string): MetricSample[] {
  const path = metricsPath(stateDir);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try {
      const sample = JSON.parse(line) as MetricSample;
      return typeof sample.at === "string" ? [sample] : [];
    } catch {
      // An empty or half-written line is not a sample.
      return [];
    }
  });
}

/** Appends one sample; rewrites the file without samples past `keepDays` once the oldest is a day over. */
export function addSample(stateDir: string, sample: MetricSample, keepDays: number): void {
  mkdirSync(stateDir, { recursive: true });
  appendFileSync(metricsPath(stateDir), `${JSON.stringify(sample)}\n`);
  const all = readSamples(stateDir);
  const limit = Date.parse(sample.at) - keepDays * DAY_MS;
  if (all.length && Date.parse(all[0]!.at) < limit - DAY_MS) {
    writeFileSync(metricsPath(stateDir), all.filter((entry) => Date.parse(entry.at) >= limit).map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  }
}

/** Latest known value of each limited metric that is over its limit (0: no limit). */
export function warningsOf(samples: MetricSample[], warn: AppConfig["metrics"]["warn"]): MetricsView["warnings"] {
  const latest = (read: (sample: MetricSample) => number | null) => {
    for (let index = samples.length - 1; index >= 0; index--) {
      const value = read(samples[index]!);
      if (value !== null) return value;
    }
    return null;
  };
  const values: Record<MetricName, number | null> = {
    serverMs: samples.at(-1)?.serverMs ?? null,
    searchMs: latest((sample) => sample.searchMs),
    brainGb: latest((sample) => (sample.brainBytes === null ? null : sample.brainBytes / GB)),
    pendingSummaries: latest((sample) => sample.pendingSummaries),
  };
  return (Object.keys(values) as MetricName[]).flatMap((metric) => {
    const value = values[metric];
    const limit = warn[metric];
    return limit > 0 && value !== null && value > limit ? [{ metric, value, limit }] : [];
  });
}

export function metricsView(stateDir: string, config: AppConfig["metrics"]): MetricsView {
  const samples = readSamples(stateDir);
  // Every n-th sample, always including the newest.
  const step = Math.ceil(samples.length / MAX_POINTS) || 1;
  const thinned = samples.filter((_, index) => (samples.length - 1 - index) % step === 0);
  return { intervalMinutes: config.intervalMinutes, samples: thinned, warnings: warningsOf(samples, config.warn) };
}
