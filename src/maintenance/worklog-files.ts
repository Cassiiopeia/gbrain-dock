// Disk access shared by the worklog job and the worklog view: Java regex pieces, file checks and gbrain's content folder.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { errorMessage } from "../core/errors.ts";
import { m } from "../core/i18n.ts";

/** Java regex pieces: \s is ASCII whitespace, . excludes every Java line terminator. */
export const JAVA_WS = "[ \\t\\n\\x0B\\f\\r]";
export const JAVA_DOT = "[^\\n\\r\\u0085\\u2028\\u2029]";
/** MULTILINE ^ and $ as java.util.regex defines them (CRLF counts as one terminator). */
export const JAVA_LINE_START = "(?<=^|[\\n\\u0085\\u2028\\u2029]|\\r(?!\\n))";
export const JAVA_LINE_END = "(?=[\\r\\u0085\\u2028\\u2029]|(?<!\\r)\\n|$)";
export const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    // Missing or unreadable: not a folder we can use.
    return false;
  }
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    // Missing or unreadable: treated as absent.
    return false;
  }
}

/** gbrain's registered default source folder: <GBRAIN_HOME>/.gbrain/content/<brain id>/default (brain id differs per install). */
export function contentRoot(ctx: Ctx): string {
  const content = join(ctx.gbrainHome, ".gbrain", "content");
  let brains: string[];
  try {
    brains = readdirSync(content);
  } catch (e) {
    // No content folder means gbrain never wrote a page to disk; say which folder was expected.
    throw new DockError("worklog_no_content", `${m("worklog-files.01", { content, e: errorMessage(e) })}`);
  }
  const roots = brains.map((brain) => join(content, brain, "default")).filter(isDirectory);
  if (roots.length !== 1) {
    throw new DockError("worklog_no_content", `${m("worklog-files.02", { length: roots.length })}${content}`);
  }
  return roots[0];
}

/** UTF-8 decode like new String(bytes, UTF_8): a BOM is kept as U+FEFF. */
export function readUtf8(path: string): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(readFileSync(path));
}
