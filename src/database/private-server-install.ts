// Getting the server program: what this PC must have first, the download from EDB, and unpacking only what is needed.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { DockError } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { downloadDir, downloadFile, fileSha256, realSpawnRun, tlsFetch, type ProgressFn } from "../core/download.ts";
import { PRIVATE_POSTGRES_URL, VC_RUNTIME_PAGE } from "../core/endpoints.ts";
import { sha256 } from "../core/fsutil.ts";
import { serverLayout, type ServerLayout } from "./private-server-layout.ts";
import { isUnused, NEEDED_BYTES, PGVECTOR_FILES, POSTGRES, ZIP_PARTS } from "./private-server-release.ts";

const VC_RUNTIME_DLLS = ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"];

const systemRoot = (env: Ctx["env"]) => env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? "C:\\Windows";

export function missingRuntime(env: Ctx["env"], exists: (path: string) => boolean = existsSync): string[] {
  return VC_RUNTIME_DLLS.filter((name) => !exists(join(systemRoot(env), "System32", name)));
}

/** PostgreSQL opens files through the system code page: a letter outside it makes a path unusable. */
async function unusablePaths(paths: string[]): Promise<string[]> {
  const beyondAscii = paths.filter((path) => [...path].some((char) => char.charCodeAt(0) > 127));
  if (!beyondAscii.length) return [];
  const encoded = Buffer.from(beyondAscii.join("\n"), "utf8").toString("base64");
  const script = `$e=[Text.Encoding]::Default; $i=0; foreach ($p in [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')).Split([char]10)) { if ($e.GetString($e.GetBytes($p)) -cne $p) { $i }; $i++ }`;
  const result = await realSpawnRun(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script], { timeoutMs: 60_000 });
  if (result.exitCode !== 0) throw new DockError("internal", "the folder names could not be checked");
  return result.stdout.split(/\r?\n/).filter((line) => line.trim()).map((line) => beyondAscii[Number(line)]!);
}

function freeBytes(folder: string): number {
  let existing = folder;
  while (!existsSync(existing) && existing !== parse(existing).root) existing = dirname(existing);
  const disk = statfsSync(existing);
  return Number(disk.bavail) * Number(disk.bsize);
}

export const isProgramInstalled = (layout: ServerLayout) => existsSync(join(layout.bin, "postgres.exe")) && existsSync(join(layout.program, "lib", "vector.dll"));

/** Everything that can refuse, asked before a single byte is downloaded. */
export async function checkThisComputer(ctx: Ctx): Promise<void> {
  if (process.platform !== "win32" || process.arch !== "x64") throw new DockError("bad_request", "Dock can set up PostgreSQL itself only on Windows (x64) for now; use a PostgreSQL server you already have");
  const missing = missingRuntime(ctx.env);
  if (missing.length) throw new DockError("bad_request", `this PC lacks the Microsoft Visual C++ runtime (${missing.join(", ")}). Install it from Microsoft, then try again: ${VC_RUNTIME_PAGE}`);
  const layout = serverLayout(ctx);
  const unusable = await unusablePaths([layout.program, layout.data]);
  if (unusable.length) throw new DockError("bad_request", `PostgreSQL cannot open this folder, its name has letters outside the Windows system language: ${unusable[0]}`);
  if (isProgramInstalled(layout)) return;
  const free = freeBytes(ctx.installDir);
  if (free < NEEDED_BYTES) throw new DockError("not_enough_disk_space", `not enough free space: ${Math.ceil(NEEDED_BYTES / 1e6)} MB needed, ${Math.floor(free / 1e6)} MB free on the drive of ${ctx.installDir}`);
}

/** The files this exe carries are written out only when they are the ones that were built. */
function addPgvector(program: string): void {
  for (const file of PGVECTOR_FILES) {
    const bytes = readFileSync(file.source);
    if (sha256(bytes) !== file.sha256) throw new DockError("sha256_mismatch", `${file.target.at(-1)} in this copy of GBrain-Dock is not the file that was built`);
    const target = join(program, ...file.target);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}

async function unpack(ctx: Ctx, zip: string, layout: ServerLayout): Promise<void> {
  const partial = `${layout.program}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const tar = join(systemRoot(ctx.env), "System32", "tar.exe");
  const result = await realSpawnRun([tar, "-xf", zip, "-C", partial, ...ZIP_PARTS], { timeoutMs: 30 * 60_000 });
  if (result.exitCode !== 0) throw new DockError("extract_failed", `cannot unpack PostgreSQL: ${result.stderr.trim().split("\n").pop() ?? result.exitCode}`);
  const unpacked = join(partial, "pgsql");
  for (const folder of ["bin", "lib"] as const) {
    for (const name of readdirSync(join(unpacked, folder))) if (isUnused(folder, name)) rmSync(join(unpacked, folder, name), { recursive: true, force: true });
  }
  addPgvector(unpacked);
  rmSync(layout.program, { recursive: true, force: true });
  renameSync(unpacked, layout.program);
  rmSync(partial, { recursive: true, force: true });
}

/** Downloads (resumable), checks, unpacks and deletes the zip. Nothing to do when the program is already there. */
export async function installProgram(ctx: Ctx, onProgress?: ProgressFn): Promise<void> {
  const layout = serverLayout(ctx);
  if (isProgramInstalled(layout)) return;
  const zip = join(downloadDir(ctx), POSTGRES.zipName);
  // Left by an attempt that stopped while unpacking
  const isKept = existsSync(zip) && (await fileSha256(zip)) === POSTGRES.zipSha256;
  if (!isKept) await downloadFile(PRIVATE_POSTGRES_URL, zip, { fetch: await tlsFetch(ctx), sha256: POSTGRES.zipSha256, phase: "PostgreSQL", timeoutMs: 60_000, onProgress });
  onProgress?.({ phase: "PostgreSQL: unpack", pct: null, bytes: 0, total: null });
  await unpack(ctx, zip, layout);
  rmSync(zip, { force: true });
}
