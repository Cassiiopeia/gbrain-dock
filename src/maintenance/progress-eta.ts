// When a running job will end, from the speed it showed so far.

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
