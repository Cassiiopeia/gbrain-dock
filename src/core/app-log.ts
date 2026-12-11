// logs/gbrain-dock.log: what gbrain-dock itself did and where it failed, one line per event: `<ISO time> <LEVEL> [<source>] <message>`.
// The gbrain server's own output stays in gbrain-server.log, Ollama's in ollama.log, import/embed output in maintenance.log.
// Written by the supervisor, the engine API, the web UI server and the update helper; rotated like every log (5 MB x 5).

import { join } from "node:path";
import type { Ctx } from "./context.ts";
import { appendRotating } from "./log-rotate.ts";
import { redactText } from "./redact.ts";

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

export function appLogPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "logs", "gbrain-dock.log");
}

export interface AppLog {
  readonly path: string;
  debug(source: string, message: string): void;
  info(source: string, message: string): void;
  warn(source: string, message: string): void;
  error(source: string, message: string): void;
}

/** Writer for gbrain-dock.log. `known` lists secret values (read when a line is written) masked in addition to the generic patterns. */
export function makeAppLog(ctx: Pick<Ctx, "stateDir">, known: () => (string | null | undefined)[] = () => [], now: () => Date = () => new Date()): AppLog {
  const path = appLogPath(ctx);
  const write = (level: LogLevel, source: string, message: string) => {
    const lines = message.replace(/\r/g, "").split("\n").filter((line) => line.length > 0);
    if (!lines.length) return;
    const stamp = now().toISOString();
    appendRotating(path, `${lines.map((line) => `${stamp} ${level} [${source}] ${redactText(line, known())}`).join("\n")}\n`);
  };
  return {
    path,
    debug: (source, message) => write("DEBUG", source, message),
    info: (source, message) => write("INFO", source, message),
    warn: (source, message) => write("WARN", source, message),
    error: (source, message) => write("ERROR", source, message),
  };
}
