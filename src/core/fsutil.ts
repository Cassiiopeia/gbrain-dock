import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { errorMessage } from "./errors.ts";

export function sha256(text: string | Buffer | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

export function fileSha256OrNull(path: string): string | null {
  try {
    return sha256(readFileSync(path));
  } catch {
    // Missing or unreadable file: no hash.
    return null;
  }
}

export function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    // Missing or unreadable file: callers treat null as "not there".
    return null;
  }
}

/** readText for a file about to be written over: only "not there" is null, any other read error stops the write. */
export function readTextToRewrite(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    // Not there is the one answer that lets a writer create the file
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Strip // and /* *\/ comments and trailing commas outside strings (JSONC as Cursor/VS Code write it). */
export function stripJsonc(text: string): string {
  let out = "";
  let isInString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];
    if (isInString) {
      out += char;
      if (char === "\\") {
        out += nextChar ?? "";
        i++;
      } else if (char === '"') isInString = false;
      continue;
    }
    if (char === '"') {
      isInString = true;
      out += char;
    } else if (char === "/" && nextChar === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (char === "/" && nextChar === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else out += char;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export type JsonRead = { state: "missing" } | { state: "invalid"; error: string } | { state: "ok"; value: Record<string, unknown> };

/** Read a JSON object file. Missing and invalid are reported separately: an invalid file is never overwritten. */
export function readJsonObject(path: string, opts: { jsonc?: boolean } = {}): JsonRead {
  let text: string | null;
  try {
    text = readTextToRewrite(path);
  } catch (e) {
    // There but unreadable: never "missing", or a writer would replace it
    return { state: "invalid", error: errorMessage(e) };
  }
  if (text === null) return { state: "missing" };
  try {
    const parsed = JSON.parse(opts.jsonc ? stripJsonc(text.replace(/^﻿/, "")) : text.replace(/^﻿/, ""));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { state: "invalid", error: "not a JSON object" };
    return { state: "ok", value: parsed };
  } catch (e) {
    return { state: "invalid", error: errorMessage(e) };
  }
}

/** A file another program holds open (an AI tool reading its own config, a virus scanner) makes the rename fail for a moment. */
const RENAME_WAITS_MS = [50, 100, 200, 300, 400];
const TRANSIENT_RENAME_ERRORS: Record<string, true> = { EPERM: true, EBUSY: true, EACCES: true };

function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      // Only a brief lock by another program is retried; any other error goes to the caller.
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (!TRANSIENT_RENAME_ERRORS[code]) throw e;
      if (attempt >= RENAME_WAITS_MS.length) {
        // A reader that allows writes but not replacing: overwrite in place. The temp file still holds the full text if this fails.
        copyFileSync(from, to);
        rmSync(from, { force: true });
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_WAITS_MS[attempt]);
    }
  }
}

/** Write through a temp file (flushed to disk) and rename, so a crash or power loss never leaves a half-written config. */
export function writeTextAtomic(path: string, text: string, opts: { private?: boolean } = {}): void {
  mkdirSync(dirname(path), { recursive: true });
  const tempPath = `${path}.gbrain-dock-tmp-${process.pid}`;
  try {
    const fd = openSync(tempPath, "w");
    try {
      writeSync(fd, text, null, "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (opts.private) {
      try {
        chmodSync(tempPath, 0o600);
      } catch {
        // chmod is advisory on Windows; the file lives under the user profile
      }
    }
    renameWithRetry(tempPath, path);
  } catch (e) {
    // A failed write or rename must not leave the temp file behind.
    rmSync(tempPath, { force: true });
    throw e;
  }
}

/** Detect the indentation a JSON file already uses so a rewrite keeps its look. */
export function detectIndent(text: string | null): string | number {
  const match = text?.match(/\n([ \t]+)"/);
  if (!match) return 2;
  return match[1].startsWith("\t") ? "\t" : match[1].length;
}

export function writeBytesAtomic(path: string, bytes: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tempPath = `${path}.gbrain-dock-tmp-${process.pid}`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
}

export function writeJsonAtomic(path: string, value: unknown, opts: { private?: boolean; indent?: string | number; hasFinalNewline?: boolean } = {}): void {
  // hasFinalNewline false keeps a file that never had one (Claude Code's ~/.claude.json) byte-identical after a round trip.
  writeTextAtomic(path, JSON.stringify(value, null, opts.indent ?? 2) + (opts.hasFinalNewline === false ? "" : "\n"), opts);
}

/** Deep structural equality for JSON values (key order ignored). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const arrayB = b as unknown[];
    return a.length === arrayB.length && a.every((item, index) => jsonEqual(item, arrayB[index]));
  }
  const keysA = Object.keys(a as object);
  const keysB = Object.keys(b as object);
  return keysA.length === keysB.length && keysA.every((key) => jsonEqual((a as any)[key], (b as any)[key]));
}

export function getPointer(obj: unknown, pointer: string[]): unknown {
  let node: unknown = obj;
  for (const key of pointer) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

export function setPointer(obj: Record<string, unknown>, pointer: string[], value: unknown): void {
  let node: Record<string, unknown> = obj;
  for (const key of pointer.slice(0, -1)) {
    const next = node[key];
    if (next === null || typeof next !== "object" || Array.isArray(next)) node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  node[pointer[pointer.length - 1]] = value;
}

export function deletePointer(obj: Record<string, unknown>, pointer: string[]): void {
  const parent = getPointer(obj, pointer.slice(0, -1));
  if (parent && typeof parent === "object") delete (parent as Record<string, unknown>)[pointer[pointer.length - 1]];
}

/** Path-safe stamp: 20261203-171500 */
export function stamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Turn an absolute path into a relative folder name usable under backups/. */
export function pathKey(path: string): string {
  return path.replace(/^([A-Za-z]):/, "$1").replace(/[\\/:]+/g, "_").replace(/^_+/, "");
}

/** Copy a file into backupRoot keeping a readable name; returns the backup path or null when the file is missing. */
export function backupFile(path: string, backupRoot: string): string | null {
  if (!existsSync(path)) return null;
  const target = join(backupRoot, pathKey(path));
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(path, target);
  // AI tool files can hold access keys: only the owner may read the copy (Windows relies on the profile folder).
  if (process.platform !== "win32") chmodSync(target, 0o600);
  return target;
}

/** Text as a literal inside a RegExp */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    // Missing or unreadable: not a folder we can use.
    return false;
  }
}
