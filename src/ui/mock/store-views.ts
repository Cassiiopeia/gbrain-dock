// The read-mostly screens of the dev server (--mock) kept apart from the main store: logs, sessions and the memory.

import type { LogViewMethods } from "../types-logs.ts";
import type { FeedbackViewMethods } from "../types-feedback.ts";
import type { MemoryViewMethods } from "../types-memory.ts";
import type { ActivityViewMethods } from "../types-activity.ts";
import type { BackfillViewMethods } from "../types-backfill.ts";
import type { WindowViewMethods } from "../types-window.ts";
import type { MetricsViewMethods } from "../types-metrics.ts";
import { mockActivityMethods } from "./store-activity.ts";
import { mockBackfillMethods } from "./store-backfill.ts";
import { mockFeedbackMethods } from "./store-feedback.ts";
import { mockLogMethods } from "./store-logs.ts";
import { mockMemoryMethods } from "./store-memory.ts";
import { mockMetricsMethods } from "./store-metrics.ts";

export function mockViewMethods(now?: () => number): LogViewMethods & MemoryViewMethods & FeedbackViewMethods & BackfillViewMethods & ActivityViewMethods & WindowViewMethods & MetricsViewMethods {
  const backfill = mockBackfillMethods(now);
  return { ...mockLogMethods(), ...mockMemoryMethods(now), ...mockFeedbackMethods(), ...backfill, ...mockActivityMethods(backfill, now), ...mockMetricsMethods(now), openAppWindow: async () => ({ opened: true, mode: "webview2", reason: null }) };
}
