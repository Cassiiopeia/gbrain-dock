// Measurements of this PC's gbrain kept over time (src/metrics/) and the limits that raise a warning.

/** One measurement. null: that value could not be read at that moment. */
export interface MetricSample {
  at: string;
  /** How long gbrain's health check took to answer. */
  serverMs: number | null;
  /** Size of the brain folder. */
  brainBytes: number | null;
  /** Pages in the brain and chunks still waiting for an embedding (gbrain get_stats). */
  pages: number | null;
  pendingEmbeddings: number | null;
  /** Stored sessions not summarized yet. */
  pendingSummaries: number | null;
  /** Searches made on the memory screen since the previous sample, and their average time. */
  searches: number;
  searchMs: number | null;
}

export type MetricName = "serverMs" | "searchMs" | "brainGb" | "pendingSummaries";

export interface MetricsView {
  /** 0: measuring is off. */
  intervalMinutes: number;
  /** Oldest first, thinned to at most 200. */
  samples: MetricSample[];
  /** Limits passed by the latest values. */
  warnings: Array<{ metric: MetricName; value: number; limit: number }>;
}
