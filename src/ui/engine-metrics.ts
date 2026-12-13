// The dashboard's performance card over the engine API.

import type { MetricsView } from "../core/contract-metrics.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { MetricsViewMethods } from "./types-metrics.ts";

export function metricsMethods(calls: EngineCalls): MetricsViewMethods {
  return { getMetrics: () => calls.call<MetricsView>("GET", "/metrics") };
}
