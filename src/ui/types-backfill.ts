// The part of EngineAdapter behind "import past conversations": what an import would add, start, progress and stop.

import type { BackfillPreview, BackfillProgress, BackfillStartRequest } from "../core/contract-backfill.ts";

export interface BackfillPreviewParams {
  /** Profile ids to total over; every profile when omitted. */
  profiles?: string[];
  from?: string;
  to?: string;
}

export interface BackfillViewMethods {
  getBackfillPreview(params?: BackfillPreviewParams): Promise<BackfillPreview>;
  startBackfill(request: BackfillStartRequest): Promise<BackfillProgress>;
  /** Tries only the failed sessions again, in the background. */
  retryBackfillFailures(): Promise<BackfillProgress>;
  getBackfillProgress(): Promise<BackfillProgress>;
  stopBackfill(): Promise<BackfillProgress>;
}
