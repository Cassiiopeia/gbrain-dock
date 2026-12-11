// The merged log view: every source is read as a stream (reader.ts) and a k-way merge picks the next entry by time,
// so a page costs the size of the page, not the size of the files. A cursor carries the position of every source;
// the next request resumes there, also after a rotation (positions name files by an id a rename keeps).

import type { Ctx } from "../core/context.ts";
import { readJsonObject } from "../core/fsutil.ts";
import { redactText } from "../core/redact.ts";
import { entryTime, isoToEpoch, LEVEL_ORDER, parseTagged, type LogEntry, type LogLevel } from "./parse.ts";
import { readChain, type Cursor, type Direction, type ReadEntry } from "./reader.ts";
import { listChain, logSources, type LogSource } from "./sources.ts";

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 1000;
/** Entries examined per request (matching or not); a search over a huge log stops here and says so. */
export const DEFAULT_MAX_SCAN = 20_000;

export interface LogQuery {
  limit?: number;
  /** Opaque value from a previous page's `next`. */
  cursor?: string | null;
  /** desc: newest first (default); asc: oldest first. */
  order?: Direction;
  /** Source ids; empty or absent: all. */
  sources?: string[];
  /** Entries below this level are left out. */
  minLevel?: LogLevel;
  /** Epoch ms, inclusive. */
  since?: number;
  until?: number;
  /** Words that must all appear (case-insensitive) in the message or tag. */
  text?: string;
  maxScan?: number;
  /** Zone of zone-less timestamps (minutes east of UTC); default: this PC's zone. */
  zoneOffsetMinutes?: number;
}

export interface LogEntryView {
  ts: string;
  level: LogLevel;
  source: string;
  tag: string | null;
  message: string;
  isTimeInherited?: boolean;
}

export interface LogPage {
  entries: LogEntryView[];
  /** Cursor for the next page; null when nothing more matches. */
  next: string | null;
  scanned: number;
  /** The scan budget ran out before the page was full: ask again with `next` to keep searching. */
  isScanLimited: boolean;
}

export function encodeCursor(positions: Record<string, Cursor>): string {
  return Buffer.from(JSON.stringify(positions), "utf8").toString("base64url");
}

export function decodeCursor(value: string | null | undefined): Record<string, Cursor> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, Cursor>;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    // A cursor the caller made up: start from the beginning instead of failing the page.
    return {};
  }
}

/** Entries of the update helper's result: one per step line ("<ISO> message"), in step order. */
function updateEntries(source: LogSource): LogEntry[] {
  const read = readJsonObject(source.path);
  if (read.state !== "ok" || !Array.isArray(read.value.steps)) return [];
  const entries: LogEntry[] = [];
  for (const step of read.value.steps as unknown[]) {
    const head = typeof step === "string" ? /^(\S+)\s+(.*)$/s.exec(step) : null;
    const ts = head ? isoToEpoch(head[1]) : Number.NaN;
    if (!head || Number.isNaN(ts)) continue;
    const parsed = parseTagged(`${head[1]} [update] ${head[2]}`);
    if (parsed) entries.push({ ...parsed, source: source.id });
  }
  return entries;
}

/** The update result as a "file" of its own: positions are step numbers. */
function* readUpdate(source: LogSource, direction: Direction, start: Cursor | undefined): Generator<ReadEntry> {
  const entries = updateEntries(source);
  const id = "update-result";
  if (direction === "asc") for (let i = start?.o ?? 0; i < entries.length; i++) yield { entry: entries[i], after: { f: id, o: i + 1 } };
  else for (let i = Math.min(start?.o ?? entries.length, entries.length) - 1; i >= 0; i--) yield { entry: entries[i], after: { f: id, o: i } };
}

interface Budget {
  scanned: number;
  max: number;
}

/** One source with a one-entry lookahead; `position` is where a next page would resume. */
class SourceStream {
  private readonly iterator: Generator<ReadEntry>;
  private head: ReadEntry | null | undefined;
  position: Cursor | undefined;
  exhaustedByBudget = false;

  constructor(
    readonly rank: number,
    readonly id: string,
    iterator: Generator<ReadEntry>,
    start: Cursor | undefined,
    private readonly matches: (entry: LogEntry) => "yes" | "no" | "stop",
    private readonly budget: Budget,
  ) {
    this.iterator = iterator;
    this.position = start;
  }

  /** The next entry that matches the filters, or null at the end of the source (or of the budget). */
  peek(): ReadEntry | null {
    if (this.head !== undefined) return this.head;
    for (;;) {
      if (this.budget.scanned >= this.budget.max) {
        this.exhaustedByBudget = true;
        return (this.head = null);
      }
      const next = this.iterator.next();
      if (next.done) return (this.head = null);
      this.budget.scanned++;
      const verdict = this.matches(next.value.entry);
      if (verdict === "stop") return (this.head = null);
      if (verdict === "yes") return (this.head = next.value);
      this.position = next.value.after;
    }
  }

  take(): ReadEntry {
    const taken = this.peek()!;
    this.position = taken.after;
    this.head = undefined;
    return taken;
  }
}

function matcher(query: LogQuery, order: Direction): (entry: LogEntry) => "yes" | "no" | "stop" {
  const min = LEVEL_ORDER[query.minLevel ?? "DEBUG"];
  const words = (query.text ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return (entry) => {
    // Sources are in time order, so past the end of the window nothing after it can match.
    if (order === "desc" && query.since !== undefined && entry.ts < query.since) return "stop";
    if (order === "asc" && query.until !== undefined && entry.ts > query.until) return "stop";
    if (query.since !== undefined && entry.ts < query.since) return "no";
    if (query.until !== undefined && entry.ts > query.until) return "no";
    if (LEVEL_ORDER[entry.level] < min) return "no";
    if (words.length) {
      const haystack = `${entry.message}\n${entry.tag ?? ""}`.toLowerCase();
      if (!words.every((word) => haystack.includes(word))) return "no";
    }
    return "yes";
  };
}

function view(entry: LogEntry): LogEntryView {
  return { ts: entryTime(entry.ts), level: entry.level, source: entry.source, tag: entry.tag, message: redactText(entry.message), ...(entry.isTimeInherited ? { isTimeInherited: true } : {}) };
}

/** One page of the merged log. Equal times keep a fixed order (by source, then file order), so pages never overlap or skip. */
export function queryLogs(ctx: Pick<Ctx, "stateDir">, query: LogQuery = {}): LogPage {
  const order: Direction = query.order === "asc" ? "asc" : "desc";
  const limit = Math.min(Math.max(Math.floor(query.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
  const wanted = new Set(query.sources ?? []);
  const positions = decodeCursor(query.cursor);
  const budget: Budget = { scanned: 0, max: query.maxScan ?? DEFAULT_MAX_SCAN };
  const matches = matcher(query, order);

  const streams: SourceStream[] = [];
  for (const [rank, source] of logSources(ctx).entries()) {
    if (wanted.size && !wanted.has(source.id)) continue;
    const start = positions[source.id];
    const iterator = source.kind === "update" ? readUpdate(source, order, start) : readChain({ source: source.id, chain: listChain(source), parser: source.parser, direction: order, start, zoneOffsetMinutes: query.zoneOffsetMinutes });
    streams.push(new SourceStream(rank, source.id, iterator, start, matches, budget));
  }

  const entries: LogEntryView[] = [];
  while (entries.length < limit) {
    let best: SourceStream | null = null;
    let bestEntry: LogEntry | null = null;
    for (const stream of streams) {
      const head = stream.peek();
      if (!head) continue;
      const better = !bestEntry || (order === "desc" ? head.entry.ts > bestEntry.ts || (head.entry.ts === bestEntry.ts && stream.rank > best!.rank) : head.entry.ts < bestEntry.ts || (head.entry.ts === bestEntry.ts && stream.rank < best!.rank));
      if (better) {
        best = stream;
        bestEntry = head.entry;
      }
    }
    if (!best) break;
    entries.push(view(best.take().entry));
  }

  const more = streams.some((stream) => stream.peek() !== null);
  const isScanLimited = streams.some((stream) => stream.exhaustedByBudget);
  const next: Record<string, Cursor> = {};
  for (const stream of streams) if (stream.position) next[stream.id] = stream.position;
  return { entries, next: more || isScanLimited ? encodeCursor({ ...positions, ...next }) : null, scanned: budget.scanned, isScanLimited };
}

/** The newest log time of a level or worse since `since`, or null: the red dot of the log menu. */
export function lastProblemAt(ctx: Pick<Ctx, "stateDir">, since: number): number | null {
  const page = queryLogs(ctx, { limit: 1, minLevel: "ERROR", since, order: "desc" });
  return page.entries.length ? Date.parse(page.entries[0].ts) : null;
}

