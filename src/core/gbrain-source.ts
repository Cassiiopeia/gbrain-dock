// gbrain from a company server or a file instead of GitHub (config.gbrain.installSource): the "Source code (tar.gz)"
// archive of gbrain. gbrain also depends on packages fetched by URL from GitHub; each of those is read from the same
// folder (or URL directory) as the archive, under its own file name, and the archive's package.json is pointed at the
// copy, so `bun add -g` needs nothing but the npm registry.

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DockError } from "./contract.ts";
import type { Ctx } from "./context.ts";
import { downloadFile, tlsFetch, type FetchFn, type ProgressFn } from "./download.ts";
import { errorMessage } from "./errors.ts";
import { sha256, writeBytesAtomic } from "./fsutil.ts";
import { redactText } from "./redact.ts";

const BLOCK = 512;
/** Prepared archives kept (each is tens of MB); the global package.json names only the newest. */
const KEEP_PREPARED = 3;

export function isAbsolutePath(value: string): boolean {
  return /^([A-Za-z]:[\\/]|\\\\|\/)/.test(value);
}

export function isInstallSource(value: string): boolean {
  const isLocation = /^https?:\/\/[^/]+\/./i.test(value) || isAbsolutePath(value);
  return isLocation && /\.(tar\.gz|tgz)([?#].*)?$/i.test(value);
}

export interface SourceOptions {
  fetch?: FetchFn;
  onProgress?: ProgressFn;
}

export function gbrainSourceDir(ctx: Ctx): string {
  return join(ctx.installDir, "gbrain-source");
}

const isUrl = (value: string) => /^https?:\/\//i.test(value);

/** Where a file named `name` sits next to the archive. */
function siblingOf(source: string, name: string): string {
  return isUrl(source) ? new URL(name, source).href : join(dirname(source), name);
}

async function readLocation(ctx: Ctx, location: string, opts: SourceOptions): Promise<Uint8Array> {
  const shown = redactText(location);
  try {
    if (!isUrl(location)) return readFileSync(location);
    const dest = join(gbrainSourceDir(ctx), "incoming", "download");
    // A leftover of another file must not be resumed or reused.
    rmSync(dest, { force: true });
    rmSync(`${dest}.part`, { force: true });
    await downloadFile(location, dest, { fetch: await tlsFetch(ctx, opts.fetch), onProgress: opts.onProgress, phase: "gbrain: download", timeoutMs: 120_000 });
    const bytes = readFileSync(dest);
    rmSync(dest, { force: true });
    return bytes;
  } catch (e) {
    throw new DockError("gbrain_source_unreadable", `cannot read ${shown}: ${errorMessage(e)}`, "check the address or file in Settings > Company network > gbrain install source");
  }
}

interface TarEntry {
  name: string;
  start: number;
  /** End of the entry's data including its padding. */
  end: number;
  size: number;
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes).replace(/\0[\s\S]*$/, "");

/** The archive's top-level package.json (one folder deep, as GitHub and npm archives are). */
function findPackageJson(tar: Uint8Array): TarEntry {
  for (let at = 0; at + BLOCK <= tar.length; ) {
    const name = text(tar.subarray(at, at + 100));
    if (!name) break;
    const size = parseInt(text(tar.subarray(at + 124, at + 136)).trim() || "0", 8);
    const end = at + BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (/^(\.\/)?[^/]+\/package\.json$/.test(name)) return { name, start: at, end, size };
    at = end;
  }
  throw new DockError("gbrain_source_invalid", "the archive has no <folder>/package.json: it is not a gbrain source archive");
}

/** The archive with one entry's content replaced; every other byte stays. */
function replaceEntry(tar: Uint8Array, entry: TarEntry, content: Uint8Array): Uint8Array {
  const header = tar.slice(entry.start, entry.start + BLOCK);
  const field = (value: string, offset: number) => header.set(new TextEncoder().encode(value), offset);
  field(`${content.length.toString(8).padStart(11, "0")}\0`, 124);
  field("        ", 148);
  field(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148);
  const padded = new Uint8Array(Math.ceil(content.length / BLOCK) * BLOCK);
  padded.set(content);
  const out = new Uint8Array(entry.start + BLOCK + padded.length + (tar.length - entry.end));
  out.set(tar.subarray(0, entry.start));
  out.set(header, entry.start);
  out.set(padded, entry.start + BLOCK);
  out.set(tar.subarray(entry.end), entry.start + BLOCK + padded.length);
  return out;
}

interface SourceArchive {
  tar: Uint8Array;
  entry: TarEntry;
  pkg: Record<string, unknown>;
  version: string;
}

/** Read and check the configured archive: it must be a gbrain package with a version. */
export async function readGbrainSource(ctx: Ctx, opts: SourceOptions = {}): Promise<SourceArchive> {
  const source = ctx.config.gbrain.installSource;
  if (!source) throw new DockError("gbrain_source_invalid", "gbrain.installSource is not set");
  const bytes = await readLocation(ctx, source, opts);
  let tar: Uint8Array;
  let pkg: Record<string, unknown>;
  let entry: TarEntry;
  try {
    tar = Bun.gunzipSync(new Uint8Array(bytes));
    entry = findPackageJson(tar);
    pkg = JSON.parse(new TextDecoder().decode(tar.subarray(entry.start + BLOCK, entry.start + BLOCK + entry.size)));
  } catch (e) {
    throw new DockError("gbrain_source_invalid", `${redactText(source)} is not a gbrain source archive (.tar.gz): ${errorMessage(e)}`);
  }
  if (pkg.name !== "gbrain" || typeof pkg.version !== "string") throw new DockError("gbrain_source_invalid", `${redactText(source)} holds ${String(pkg.name)}, not gbrain`);
  return { tar, entry, pkg, version: pkg.version };
}

function prunePrepared(dir: string): void {
  const prepared = readdirSync(dir).filter((name) => /^gbrain-[0-9a-f]{12}\.tgz$/.test(name));
  const newest = prepared.map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => b.at - a.at);
  for (const old of newest.slice(KEEP_PREPARED)) rmSync(join(dir, old.name), { force: true });
}

/** The archive ready for `bun add -g`: URL dependencies copied next to it and pointed at. */
export async function prepareGbrainSource(ctx: Ctx, opts: SourceOptions = {}): Promise<{ spec: string; version: string }> {
  const archive = await readGbrainSource(ctx, opts);
  const source = ctx.config.gbrain.installSource!;
  const dir = gbrainSourceDir(ctx);
  mkdirSync(dir, { recursive: true });
  const dependencies = { ...(archive.pkg.dependencies as Record<string, string> | undefined) };
  for (const [name, spec] of Object.entries(dependencies)) {
    if (!/^https?:\/\//i.test(spec)) continue;
    const file = basename(new URL(spec).pathname);
    const location = siblingOf(source, file);
    let bytes: Uint8Array;
    try {
      bytes = await readLocation(ctx, location, opts);
    } catch (e) {
      throw new DockError("gbrain_source_incomplete", `gbrain needs ${name} from ${spec}; put ${file} next to the gbrain archive (${errorMessage(e)})`, `download ${spec} where the internet is reachable and copy it beside the archive`);
    }
    // The content hash in the folder name keeps bun from reusing an older copy of the same file name.
    const target = join(dir, `dep-${sha256(bytes).slice(0, 12)}`, file);
    writeBytesAtomic(target, bytes);
    dependencies[name] = `file:${target.replace(/\\/g, "/")}`;
  }
  const json = new TextEncoder().encode(JSON.stringify({ ...archive.pkg, dependencies }, null, 2));
  const packed = Bun.gzipSync(replaceEntry(archive.tar, archive.entry, json) as Uint8Array<ArrayBuffer>);
  const target = join(dir, `gbrain-${sha256(packed).slice(0, 12)}.tgz`);
  writeBytesAtomic(target, packed);
  prunePrepared(dir);
  return { spec: target.replace(/\\/g, "/"), version: archive.version };
}
