// Reading one log source as a stream of entries without loading the file: a chain of files (live + rotated copies) is
// walked from its tail backwards (newest first) or from its oldest file forwards, in 64 KB blocks. Every entry carries
// the position after it, so the next request resumes exactly there (see merge.ts for the cursor).

import { closeSync, openSync, readSync } from "node:fs";
import { entryLevel, type LineHead, type LineParser, type LogEntry } from "./parse.ts";
import type { LogFileRef } from "./sources.ts";

const BLOCK_BYTES = 64 * 1024;
/** Continuation lines kept per entry (a stack trace); the rest is counted. */
const MAX_CONTINUATION = 200;
/** One line is cut to this many characters in the message. */
const MAX_LINE_CHARS = 8000;

export type Direction = "desc" | "asc";

/** Where a source continues: the file (by its rotation-proof id) and the byte offset in it. */
export interface Cursor {
  f: string;
  o: number;
}

export interface ReadEntry {
  entry: LogEntry;
  /** Position after this entry in the reading direction. */
  after: Cursor;
}

interface RawLine {
  text: string;
  start: number;
}

function cutLine(text: string): string {
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…` : text;
}

/** Lines of [0, end) from the last to the first, with the byte range of each (blank lines are skipped). */
function* linesBackward(fd: number, end: number): Generator<RawLine> {
  let position = end;
  let carry = Buffer.alloc(0);
  while (position > 0) {
    const size = Math.min(BLOCK_BYTES, position);
    position -= size;
    const chunk = Buffer.alloc(size);
    readSync(fd, chunk, 0, size, position);
    const buffer = carry.length ? Buffer.concat([chunk, carry]) : chunk;
    let lineEnd = buffer.length;
    let newline = buffer.lastIndexOf(10, lineEnd - 1);
    while (newline >= 0) {
      const raw = buffer.subarray(newline + 1, lineEnd);
      const text = raw.toString("utf8").replace(/\r$/, "");
      if (text.length) yield { text, start: position + newline + 1 };
      lineEnd = newline;
      newline = lineEnd > 0 ? buffer.lastIndexOf(10, lineEnd - 1) : -1;
    }
    carry = buffer.subarray(0, lineEnd);
  }
  const text = carry.toString("utf8").replace(/\r$/, "");
  if (text.length) yield { text, start: 0 };
}

/** Lines of [start, size) from the first to the last, with the byte range of each (blank lines are skipped). */
function* linesForward(fd: number, start: number, size: number): Generator<RawLine> {
  let position = start;
  let carry = Buffer.alloc(0);
  let carryStart = start;
  while (position < size) {
    const length = Math.min(BLOCK_BYTES, size - position);
    const chunk = Buffer.alloc(length);
    readSync(fd, chunk, 0, length, position);
    position += length;
    const buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    let lineStart = 0;
    let newline = buffer.indexOf(10, lineStart);
    while (newline >= 0) {
      const text = buffer.subarray(lineStart, newline).toString("utf8").replace(/\r$/, "");
      if (text.length) yield { text, start: carryStart + lineStart };
      lineStart = newline + 1;
      newline = buffer.indexOf(10, lineStart);
    }
    carry = buffer.subarray(lineStart);
    carryStart += lineStart;
  }
  const text = carry.toString("utf8").replace(/\r$/, "");
  if (text.length) yield { text, start: carryStart };
}

/** Assembles entries from the lines of one file: a parsed line starts an entry, the lines after it continue it. */
function build(source: string, head: LineHead, continuation: string[], dropped: number, isTimeInherited = false): LogEntry {
  const extra = dropped > 0 ? [`… (+${dropped})`] : [];
  const message = [cutLine(head.message), ...continuation.map(cutLine), ...extra].join("\n");
  return { ts: head.ts, level: entryLevel(head, continuation), source, tag: head.tag, message, ...(isTimeInherited ? { isTimeInherited: true } : {}) };
}

export interface ReaderOptions {
  source: string;
  chain: LogFileRef[];
  parser: LineParser;
  direction: Direction;
  start?: Cursor;
  zoneOffsetMinutes?: number;
}

/** Entries of one file chain in the direction asked; `start` resumes after a previous page. */
export function* readChain(options: ReaderOptions): Generator<ReadEntry> {
  const { source, parser, direction, zoneOffsetMinutes } = options;
  // Newest file first for "desc"; oldest first for "asc".
  let files = direction === "desc" ? options.chain : [...options.chain].reverse();
  let from: number | null = null;
  if (options.start) {
    const index = files.findIndex((file) => file.id === options.start!.f);
    // The file the page stopped in was rotated away since: nothing of it is left to continue with.
    if (index < 0) return;
    files = files.slice(index);
    from = options.start.o;
  }
  let lastTs: number | null = null;
  for (const [index, file] of files.entries()) {
    const fd = openSync(file.path, "r");
    try {
      const offset = index === 0 ? from : null;
      yield* direction === "desc" ? backwardEntries(fd, file, offset ?? file.size, source, parser, zoneOffsetMinutes, () => lastTs, (ts) => (lastTs = ts)) : forwardEntries(fd, file, offset ?? 0, source, parser, zoneOffsetMinutes, (ts) => (lastTs = ts));
    } finally {
      closeSync(fd);
    }
  }
}

function* backwardEntries(fd: number, file: LogFileRef, end: number, source: string, parser: LineParser, zone: number | undefined, lastTs: () => number | null, setTs: (ts: number) => void): Generator<ReadEntry> {
  let pending: string[] = [];
  let dropped = 0;
  for (const line of linesBackward(fd, end)) {
    const head = parser(line.text, zone);
    if (!head) {
      pending.push(line.text);
      // Lines go backwards, so the oldest-read are the last in file order: keep the first MAX_CONTINUATION of the file order.
      if (pending.length > MAX_CONTINUATION) {
        pending.shift();
        dropped++;
      }
      continue;
    }
    setTs(head.ts);
    yield { entry: build(source, head, pending.reverse(), dropped), after: { f: file.id, o: line.start } };
    pending = [];
    dropped = 0;
  }
  if (pending.length) {
    // Lines before the first header of the file: they take the time of the entry after them (or the file's time).
    const ts = lastTs() ?? file.mtimeMs;
    const lines = pending.reverse();
    yield { entry: build(source, { ts, level: "INFO", tag: null, message: lines[0] }, lines.slice(1), dropped, true), after: { f: file.id, o: 0 } };
  }
}

function* forwardEntries(fd: number, file: LogFileRef, start: number, source: string, parser: LineParser, zone: number | undefined, setTs: (ts: number) => void): Generator<ReadEntry> {
  let open: { head: LineHead; continuation: string[]; dropped: number } | null = null;
  let orphans: string[] = [];
  const emit = (after: number): ReadEntry => {
    const { head, continuation, dropped } = open!;
    return { entry: build(source, head, continuation, dropped), after: { f: file.id, o: after } };
  };
  for (const line of linesForward(fd, start, file.size)) {
    const head = parser(line.text, zone);
    if (!head) {
      if (open) {
        if (open.continuation.length < MAX_CONTINUATION) open.continuation.push(line.text);
        else open.dropped++;
      } else orphans.push(line.text);
      continue;
    }
    if (open) yield emit(line.start);
    if (orphans.length) {
      yield { entry: build(source, { ts: head.ts, level: "INFO", tag: null, message: orphans[0] }, orphans.slice(1), 0, true), after: { f: file.id, o: line.start } };
      orphans = [];
    }
    setTs(head.ts);
    open = { head, continuation: [], dropped: 0 };
  }
  if (open) yield emit(file.size);
  else if (orphans.length) yield { entry: build(source, { ts: file.mtimeMs, level: "INFO", tag: null, message: orphans[0] }, orphans.slice(1), 0, true), after: { f: file.id, o: file.size } };
}
