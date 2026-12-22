// Folder sizes of the uninstall window: each path is measured in the background and read as "pending" until it is done.
// The walk stops when the window says it closed, or when nobody has asked for a while (the page or app went away).

import { pathBytesAsync } from "./storage-sizes.ts";

export interface SizeReading {
  /** null: nothing there, still measuring, or not readable. */
  bytes: number | null;
  isPending?: true;
  isFailed?: true;
}

export type SizeOf = (path: string) => Promise<SizeReading>;

/** The window asks about twice a second while sizes are pending. */
const IDLE_STOP_MS = 5_000;
/** A measured size is served this long before the path is walked again. */
const FRESH_MS = 60_000;

export interface SizeMeter {
  read: SizeOf;
  stop(): void;
}

export function createSizeMeter(): SizeMeter {
  const entries = new Map<string, { reading: SizeReading; at: number }>();
  let askedAt = 0;
  // Bumped by stop(): walks started before it end early and store nothing
  let epoch = 0;

  function start(path: string): SizeReading {
    const started = epoch;
    const shouldStop = () => started !== epoch || Date.now() - askedAt > IDLE_STOP_MS;
    const entry = { reading: { bytes: null, isPending: true } as SizeReading, at: Date.now() };
    entries.set(path, entry);
    const store = (reading: SizeReading) => {
      if (shouldStop()) {
        if (entries.get(path) === entry) entries.delete(path);
        return;
      }
      entry.reading = reading;
      entry.at = Date.now();
    };
    pathBytesAsync(path, { isStrict: true, shouldStop }).then(
      (bytes) => store({ bytes }),
      () => store({ bytes: null, isFailed: true }),
    );
    return entry.reading;
  }

  return {
    async read(path) {
      askedAt = Date.now();
      const entry = entries.get(path);
      if (entry && (entry.reading.isPending || askedAt - entry.at < FRESH_MS)) return entry.reading;
      return start(path);
    },
    stop() {
      epoch++;
      entries.clear();
    },
  };
}
