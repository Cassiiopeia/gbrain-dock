// Mock measurements for the dev server (--mock): a day of samples with a silence in the middle and one limit passed.

import type { MetricSample } from "../../core/contract-metrics.ts";
import type { MetricsViewMethods } from "../types-metrics.ts";

const INTERVAL_MS = 15 * 60_000;
const GB = 1024 ** 3;

export function mockMetricsMethods(now: () => number = Date.now): MetricsViewMethods {
  return {
    async getMetrics() {
      const samples: MetricSample[] = [];
      for (let back = 95; back >= 0; back--) {
        // The app was off for a few hours.
        if (back > 40 && back < 60) continue;
        const searches = back % 11 === 0 ? 2 : 0;
        samples.push({
          at: new Date(now() - back * INTERVAL_MS).toISOString(),
          serverMs: 40 + ((back * 37) % 90),
          brainBytes: Math.round((1.2 + (95 - back) * 0.004) * GB),
          pages: 800 + (95 - back) * 3,
          pendingEmbeddings: back % 17 === 0 ? 40 : (back % 17) * 2,
          pendingSummaries: (95 - back) % 24,
          searches,
          searchMs: searches ? 600 + ((back * 53) % 900) : null,
        });
      }
      return { intervalMinutes: 15, samples, warnings: [{ metric: "pendingSummaries", value: samples.at(-1)!.pendingSummaries!, limit: 10 }] };
    },
  };
}
