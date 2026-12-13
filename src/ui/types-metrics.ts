// The part of EngineAdapter behind the dashboard's performance card.

import type { MetricsView } from "../core/contract-metrics.ts";

export interface MetricsViewMethods {
  getMetrics(): Promise<MetricsView>;
}
