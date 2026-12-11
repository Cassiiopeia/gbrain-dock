// The log files the app keeps under <stateDir>/logs (plus the update helper's result) and how each one is read.

import { readdirSync, statSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import type { Ctx } from "../core/context.ts";
import { m } from "../core/i18n.ts";
import { LOG_KEEP_FILES, rotatedName } from "../core/log-rotate.ts";
import { maintenanceLogPath } from "../maintenance/ingest.ts";
import { ollamaLogPath } from "../serve/ollama-pid.ts";
import { serverLogPath } from "../serve/runtime.ts";
import { updateResultPath } from "../serve/update-job.ts";
import { windowLogPath } from "../ui/window/state.ts";
import { appLogPath } from "../core/app-log.ts";
import { parseLeveled, parseMaintenanceHeader, parseTagged, type LineParser } from "./parse.ts";

export interface LogSource {
  id: string;
  label: string;
  /** What the file holds, one short line for the file list. */
  about: string;
  /** Live file; rotated copies are <path>.1 (newest) .. .<LOG_KEEP_FILES>. */
  path: string;
  /** "lines": a text log read from its tail; "update": the helper's JSON result (steps become entries). */
  kind: "lines" | "update";
  parser: LineParser;
}

export const LOG_SOURCE_IDS = ["app", "gbrain", "maintenance", "ollama", "window", "update"] as const;

export function logSources(ctx: Pick<Ctx, "stateDir">): LogSource[] {
  return [
    { id: "app", label: m("logs.app.label"), about: m("logs.app.about"), path: appLogPath(ctx), kind: "lines", parser: parseLeveled },
    { id: "gbrain", label: m("logs.gbrain.label"), about: m("logs.gbrain.about"), path: serverLogPath(ctx), kind: "lines", parser: parseTagged },
    { id: "maintenance", label: m("logs.maintenance.label"), about: m("logs.maintenance.about"), path: maintenanceLogPath(ctx), kind: "lines", parser: parseMaintenanceHeader },
    { id: "ollama", label: "Ollama", about: m("logs.ollama.about"), path: ollamaLogPath(ctx), kind: "lines", parser: parseTagged },
    { id: "window", label: m("logs.window.label"), about: m("logs.window.about"), path: windowLogPath(ctx), kind: "lines", parser: parseTagged },
    { id: "update", label: m("logs.update.label"), about: m("logs.update.about"), path: updateResultPath(ctx), kind: "update", parser: parseTagged },
  ];
}

export interface LogFileRef {
  path: string;
  /** Stable across rotation (a rename keeps it): file index + creation time. */
  id: string;
  size: number;
  mtimeMs: number;
}

function refOf(path: string): LogFileRef | null {
  try {
    const fileStat = statSync(path, { bigint: true });
    if (!fileStat.isFile()) return null;
    return { path, id: `${fileStat.ino}:${fileStat.birthtimeMs}`, size: Number(fileStat.size), mtimeMs: Number(fileStat.mtimeMs) };
  } catch {
    // Missing or vanished while rotating: not part of the chain.
    return null;
  }
}

/** The live file and its rotated copies that exist, newest first. */
export function listChain(source: Pick<LogSource, "path" | "kind">): LogFileRef[] {
  const files: LogFileRef[] = [];
  const live = refOf(source.path);
  if (live) files.push(live);
  if (source.kind === "update") return files;
  for (let index = 1; index <= LOG_KEEP_FILES; index++) {
    const rotated = refOf(rotatedName(source.path, index));
    if (rotated) files.push(rotated);
  }
  return files;
}

/** Log files in the folder that belong to no known source (older versions, hand-made), for the file list. */
export function strayLogFiles(ctx: Pick<Ctx, "stateDir">): LogFileRef[] {
  const dir = dirname(serverLogPath(ctx));
  const known = new Set(logSources(ctx).flatMap((source) => [basename(source.path), ...Array.from({ length: LOG_KEEP_FILES }, (_, i) => basename(rotatedName(source.path, i + 1)))]));
  try {
    return readdirSync(dir)
      .filter((name) => /\.log(\.\d+)?$/.test(name) && !known.has(name))
      .map((name) => refOf(join(dir, name)))
      .filter((ref): ref is LogFileRef => ref !== null);
  } catch {
    // No logs folder yet.
    return [];
  }
}
