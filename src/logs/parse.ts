// Turning log lines into entries: one parser per file format, one time rule (docs/design.md 4.8): every entry is
// epoch milliseconds in UTC; a zone-less timestamp is local time, or the zone `zoneOffsetMinutes` names (tests).

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

export const LEVEL_ORDER: Record<LogLevel, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

export interface LogEntry {
  /** Epoch milliseconds, UTC. */
  ts: number;
  level: LogLevel;
  /** Id of the log source (see sources.ts). */
  source: string;
  /** The `[tag]` inside the line (app, maintenance, ollama, window ...), when the format has one. */
  tag: string | null;
  /** The line without its timestamp, level and tag; continuation lines follow after "\n". */
  message: string;
  /** The entry did not carry its own time (lines before the first header of a file): it took a neighbour's time. */
  isTimeInherited?: boolean;
}

/** What a parser makes of one line: a new entry, or null when the line continues the entry before it. */
export type LineHead = Omit<LogEntry, "source">;
export type LineParser = (line: string, zoneOffsetMinutes?: number) => LineHead | null;

const ISO = String.raw`(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))`;
const WITH_LEVEL = new RegExp(String.raw`^${ISO}\s+(DEBUG|INFO|WARN|ERROR)\s+\[([^\]]*)\]\s?(.*)$`);
const WITH_TAG = new RegExp(String.raw`^${ISO}\s+\[([^\]]*)\]\s?(.*)$`);
const LOCAL_HEADER = /^=== (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) (.*)$/;

/** Epoch ms of a zone-less wall clock time: this PC's local time, or a fixed zone when `zoneOffsetMinutes` is given. */
export function wallClockToEpoch(y: number, mo: number, d: number, h: number, mi: number, s: number, zoneOffsetMinutes?: number): number {
  if (zoneOffsetMinutes === undefined) return new Date(y, mo - 1, d, h, mi, s).getTime();
  return Date.UTC(y, mo - 1, d, h, mi, s) - zoneOffsetMinutes * 60_000;
}

/** Epoch ms of an ISO-8601 timestamp that names its zone; NaN when it does not parse. */
export function isoToEpoch(text: string): number {
  return Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

// Korean and Simplified Chinese words are written as escapes so the file holds no localized text.
const ERROR_WORDS = /\b(error|failed|failure|fatal|exception|panic|refused|denied|timed? ?out|timeout|unhandled)\b|(?:\uC2E4\uD328|\uC624\uB958|\uC608\uC678|\u5931\u8D25|\u9519\u8BEF|\u5F02\u5E38)/i;
const WARN_WORDS = /\b(warn|warning|retry|retrying|skipp(?:ed|ing)|conflict|restarting|deprecated|stale|issues:|rolled[ _]back)\b|\uACBD\uACE0|\uAC74\uB108\uB701|\uC7AC\uC2DC\uC791|\u8B66\u544A|\u8DF3\u8FC7|\u91CD\u542F/i;
/** "0 errors" and "no error" report success. */
const CLEAN_ERROR_WORDS = /\b(?:0|no|zero|without)\s+(?:errors?|failures?|failed)\b/gi;

/**
 * Level of a line whose format has none: a `level=WARN` field (Ollama), else keywords. Written lines carry their level
 * (app.log); this guess is only for gbrain-server.log, maintenance.log, ollama.log and ui-window.log.
 */
export function inferLevel(message: string): LogLevel {
  const field = /\blevel=(debug|info|warn|warning|error)\b/i.exec(message);
  if (field) {
    const name = field[1].toUpperCase();
    return name === "WARNING" ? "WARN" : (name as LogLevel);
  }
  const text = message.replace(CLEAN_ERROR_WORDS, "");
  if (ERROR_WORDS.test(text)) return "ERROR";
  if (WARN_WORDS.test(text)) return "WARN";
  return "INFO";
}

/** `<ISO> <LEVEL> [<tag>] <message>` (app.log). */
export const parseLeveled: LineParser = (line) => {
  const match = WITH_LEVEL.exec(line);
  if (!match) return null;
  const ts = isoToEpoch(match[1]);
  return Number.isNaN(ts) ? null : { ts, level: match[2] as LogLevel, tag: match[3], message: match[4] };
};

/** `<ISO> [<tag>] <message>` (gbrain-server.log, ollama.log, ui-window.log): the level is read from the text unless the line names it. */
export const parseTagged: LineParser = (line) => {
  const leveled = parseLeveled(line);
  if (leveled) return leveled;
  const match = WITH_TAG.exec(line);
  if (!match) return null;
  const ts = isoToEpoch(match[1]);
  return Number.isNaN(ts) ? null : { ts, level: inferLevel(match[3]), tag: match[2], message: match[3] };
};

/** `=== yyyy-MM-dd HH:mm:ss gbrain <args>` header lines of maintenance.log: local time; the output below is its continuation. */
export const parseMaintenanceHeader: LineParser = (line, zoneOffsetMinutes) => {
  const match = LOCAL_HEADER.exec(line);
  if (!match) return null;
  const [y, mo, d, h, mi, s] = match.slice(1, 7).map(Number);
  return { ts: wallClockToEpoch(y, mo, d, h, mi, s, zoneOffsetMinutes), level: "INFO", tag: "gbrain", message: match[7] };
};

/** Output lines of a gbrain CLI step that mean the step went wrong (a count such as "0 errors" does not). */
const OUTPUT_FAILURE = /^\s*(error|fatal)\b|\b(unhandled|traceback|exception)\b/i;

/** Level of a finished entry: continuation lines can only raise it, and only for failures a step prints. */
export function entryLevel(head: LineHead, continuation: string[]): LogLevel {
  if (head.level === "ERROR" || !continuation.length) return head.level;
  const failed = continuation.some((line) => OUTPUT_FAILURE.test(line.replace(CLEAN_ERROR_WORDS, "")));
  return failed ? "ERROR" : head.level;
}

/** ISO text of an entry's time (UTC, milliseconds), the form the API and the exported merged.log use. */
export function entryTime(ts: number): string {
  return new Date(ts).toISOString();
}

/** One entry of the merged view / export: `<UTC ISO> <LEVEL> <source>[/<tag>] <message>`, continuation lines indented. */
export function formatEntry(entry: LogEntry): string {
  const where = entry.tag && entry.tag !== entry.source ? `${entry.source}/${entry.tag}` : entry.source;
  const [first, ...rest] = entry.message.split("\n");
  return [`${entryTime(entry.ts)} ${entry.level.padEnd(5)} ${where} ${first}`, ...rest.map((line) => `    ${line}`)].join("\n");
}
