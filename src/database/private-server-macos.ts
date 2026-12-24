// The macOS half of the private server: unpacking EDB's zip, the pgvector library the app carries and whether it
// may be loaded, and which running processes are Dock's own.

import { CString, dlopen, FFIType, ptr } from "bun:ffi";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DockError } from "../core/contract.ts";
import { isCompiledDock } from "../core/runtime-install.ts";
import type { Ctx } from "../core/context.ts";
import { realSpawnRun } from "../core/download.ts";
import { PGVECTOR_VERSION, ZIP_PARTS_MACOS } from "./private-server-release.ts";

const KEPT_PROGRAMS = new Set(["postgres", "initdb", "pg_ctl", "psql", "pg_dump", "pg_restore", "pg_dumpall", "pg_controldata", "pg_isready", "pg_upgrade", "pg_resetwal", "pg_amcheck", "createdb", "dropdb"]);
const UNUSED_LIB = /(\.a$)|^(pgxs|pkgconfig)$|^(plperl|plpython|pltcl|bool_plperl|hstore_pl|hstore_plp|jsonb_pl|ltree_plpython|pldbg|plugin_debugger|system_stats)/i;

/** The zip holds several identical copies of its large libraries (ICU alone 3 x 55 MB): keep one, link the rest. */
export function linkIdenticalLibraries(folder: string): number {
  const kept = new Map<string, string>();
  let linked = 0;
  // The longest name (the full version) stays the real file
  for (const name of readdirSync(folder).filter((file) => file.endsWith(".dylib")).sort((a, b) => b.length - a.length || a.localeCompare(b))) {
    const path = join(folder, name);
    const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
    const first = kept.get(digest);
    if (!first) kept.set(digest, name);
    else {
      rmSync(path);
      symlinkSync(first, path);
      linked++;
    }
  }
  return linked;
}

export async function unpackMacos(zip: string, partial: string): Promise<void> {
  const result = await realSpawnRun(["/usr/bin/unzip", "-q", "-o", zip, ...ZIP_PARTS_MACOS, "-d", partial], { timeoutMs: 30 * 60_000 });
  if (result.exitCode !== 0) throw new DockError("extract_failed", `cannot unpack PostgreSQL: ${result.stderr.trim().split("\n").pop() ?? result.exitCode}`);
  const unpacked = join(partial, "pgsql");
  for (const name of readdirSync(join(unpacked, "bin"))) if (!KEPT_PROGRAMS.has(name)) rmSync(join(unpacked, "bin", name), { recursive: true, force: true });
  for (const name of readdirSync(join(unpacked, "lib"))) if (UNUSED_LIB.test(name)) rmSync(join(unpacked, "lib", name), { recursive: true, force: true });
  linkIdenticalLibraries(join(unpacked, "lib"));
}

/** Where the app carries the library and its two SQL files: <app>/Contents/Resources/postgres. */
export function pgvectorFolder(env: Ctx["env"], execPath: string = process.execPath): string {
  // For a checkout, where there is no app around the program; the signature is checked the same way
  return env.GBRAIN_DOCK_PGVECTOR_DIR || join(dirname(execPath), "..", "Resources", "postgres");
}

const FILES = [
  { name: "vector.dylib", target: ["lib", "postgresql", "vector.dylib"] },
  { name: "vector.control", target: ["share", "postgresql", "extension", "vector.control"] },
  { name: `vector--${PGVECTOR_VERSION}.sql`, target: ["share", "postgresql", "extension", `vector--${PGVECTOR_VERSION}.sql`] },
  { name: "pgvector-LICENSE.txt", target: ["pgvector-LICENSE.txt"] },
];

const teamOf = async (path: string) => /^TeamIdentifier=([A-Z0-9]+)$/m.exec((await realSpawnRun(["/usr/bin/codesign", "-dv", path])).stderr)?.[1] ?? null;

/**
 * Why macOS would not load this library quietly; null when it would. An unsigned one is refused by dlopen, and a
 * quarantined one that Apple has not notarized opens a Gatekeeper window while the database waits for it. The
 * attribute is never removed here: a file in that state is not one to load.
 */
export async function libraryRefusal(path: string, appProgram: string | null = isCompiledDock() ? process.execPath : null): Promise<string | null> {
  if (!existsSync(path)) return "it is missing from this copy of GBrain-Dock";
  if ((await realSpawnRun(["/usr/bin/codesign", "--verify", "--strict", path])).exitCode !== 0) return "it has no valid signature";
  // A release build of Dock carries a Developer ID team: its library must carry the same. From a checkout the
  // program is bun, whose team says nothing about Dock
  const team = appProgram ? await teamOf(appProgram) : null;
  if (team && (await teamOf(path)) !== team) return "it is not signed by the same developer as GBrain-Dock";
  const isQuarantined = (await realSpawnRun(["/usr/bin/xattr", "-p", "com.apple.quarantine", path])).exitCode === 0;
  if (isQuarantined && (await realSpawnRun(["/usr/bin/codesign", "--verify", "--check-notarization", "-R=notarized", path], { timeoutMs: 120_000 })).exitCode !== 0) {
    return "macOS holds it in quarantine and Apple has not notarized it";
  }
  return null;
}

export async function assertLibrary(path: string): Promise<void> {
  const refusal = await libraryRefusal(path);
  if (refusal) throw new DockError("internal", `the database cannot be set up: ${path} may not be loaded, ${refusal}`);
}

/** Copies the app's files into the program folder; written as new files, so no attribute comes along. */
export async function addPgvectorMacos(ctx: Pick<Ctx, "env">, program: string): Promise<void> {
  const folder = pgvectorFolder(ctx.env);
  await assertLibrary(join(folder, "vector.dylib"));
  for (const file of FILES) {
    const source = join(folder, file.name);
    if (!existsSync(source)) throw new DockError("internal", `${file.name} is missing from this copy of GBrain-Dock`);
    const target = join(program, ...file.target);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(source), { mode: statSync(source).mode });
  }
}

const PATH_BYTES = 4096;
let libproc: { proc_pidpath: (pid: number, buffer: number, size: number) => number } | null = null;

/** The program a process runs, whatever title it gave itself; null when it is gone or not ours to ask about. */
export function programOfPid(pid: number): string | null {
  libproc ??= dlopen("/usr/lib/libproc.dylib", { proc_pidpath: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 } }).symbols as unknown as NonNullable<typeof libproc>;
  const buffer = Buffer.alloc(PATH_BYTES);
  const length = libproc.proc_pidpath(pid, ptr(buffer) as unknown as number, PATH_BYTES);
  return length > 0 ? new CString(ptr(buffer), 0, length).toString() : null;
}

export async function allPids(): Promise<number[]> {
  const result = await realSpawnRun(["/bin/ps", "-axo", "pid="]);
  if (result.exitCode !== 0) throw new DockError("internal", "the running programs could not be listed");
  return result.stdout.split("\n").map((line) => Number(line.trim())).filter((pid) => pid > 0);
}
