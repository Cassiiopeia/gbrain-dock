// The log file list of the log view: per source its files with size and modification time, and the folder.

import { basename, dirname } from "node:path";
import type { Ctx } from "../core/context.ts";
import { listChain, logSources, strayLogFiles, type LogFileRef } from "./sources.ts";

export interface LogFileInfo {
  name: string;
  size: number;
  modifiedAt: string;
}

export interface LogSourceInfo {
  id: string;
  label: string;
  about: string;
  files: LogFileInfo[];
}

export interface LogFileList {
  /** The folder the files are in (what open-folder button opens). */
  dir: string;
  sources: LogSourceInfo[];
  /** *.log files no source reads (kept for the export, shown so the user can see what takes the space). */
  other: LogFileInfo[];
}

const describeFile = (file: LogFileRef): LogFileInfo => ({ name: basename(file.path), size: file.size, modifiedAt: new Date(file.mtimeMs).toISOString() });

export function listLogFiles(ctx: Pick<Ctx, "stateDir">): LogFileList {
  const sources = logSources(ctx);
  return {
    dir: dirname(sources[0].path),
    sources: sources.map((source) => ({ id: source.id, label: source.label, about: source.about, files: listChain(source).map(describeFile) })),
    other: strayLogFiles(ctx).map(describeFile),
  };
}
