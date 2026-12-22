// macOS opt-in: a marked PATH line in ~/.zprofile so that npm's omp/pi launchers (`#!/usr/bin/env bun`) find bun.
// Nothing is written unless the user asks; the file is backed up first; undo and uninstall remove only the marked block.
// ~/.zprofile is inside ctx.home, so an isolated (--home) run writes to its own copy.

import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { findBlock, removeBlock, upsertBlock } from "./blocks.ts";
import type { Ctx } from "./context.ts";
import { DockError } from "./contract.ts";
import { backupFile, readJsonObject, stamp, writeJsonAtomic } from "./fsutil.ts";
import { spawnHidden } from "./hidden-process.ts";
import { bunInstallDir } from "./runtime-install.ts";

const BLOCK_ID = "bun-path";
const LOGIN_SHELL_TIMEOUT_MS = 5_000;
const INSTALL_BUN_COMMAND = "curl -fsSL https://bun.sh/install | bash";

/** unsupported: not macOS; on_path: nothing to do; added: the block is in place; can_add: the button applies; manual: the user's own step. */
export type ShellPathState = "unsupported" | "on_path" | "added" | "can_add" | "manual";

export interface ShellPathView {
  state: ShellPathState;
  /** The shell file the block goes into. */
  file: string;
  /** The exact lines the button appends (can_add, added). */
  preview: string | null;
  /** The command to run or add by hand (can_add, manual). */
  manual: string | null;
  /** Copy of the file taken before the block was added. */
  backup: string | null;
}

export interface ShellPathDeps {
  platform?: string;
  /** Asks the user's shell where bun is (tests pass an answer). */
  findInShell?: (ctx: Ctx) => Promise<string | null>;
}

export interface ShellPathRecord {
  file: string;
  isFileCreated: boolean;
  backup: string | null;
  at: string;
}

type RecordCtx = Pick<Ctx, "stateDir">;

export const shellPathRecordPath = (ctx: RecordCtx): string => join(ctx.stateDir, "shell-path.json");

/** The record of a block that is still in its file; null when nothing was added or the user removed the block by hand. */
export function readShellPathRecord(ctx: RecordCtx): ShellPathRecord | null {
  const read = readJsonObject(shellPathRecordPath(ctx));
  if (read.state !== "ok" || typeof read.value.file !== "string") return null;
  const record = read.value as unknown as ShellPathRecord;
  return existsSync(record.file) && findBlock(readFileSync(record.file, "utf8"), BLOCK_ID, "hash") ? record : null;
}

function profilePath(ctx: Ctx): string {
  return join((!ctx.isolated && ctx.env.ZDOTDIR) || ctx.home, ".zprofile");
}

/** Appended, not prepended: a bun the user installs later keeps winning. Single quotes keep any folder name literal. */
const exportLine = (dir: string): string => `export PATH="$PATH":'${dir.replaceAll("'", "'\\''")}'`;

/** A Finder or login launch has a minimal PATH, so the user's own shell is asked too (it reads the rc files omp/pi get). */
async function findInLoginShell(ctx: Ctx): Promise<string | null> {
  const shell = ctx.env.SHELL || "/bin/zsh";
  try {
    const child = spawnHidden([shell, "-ilc", "command -v bun"], { env: { ...ctx.env, HOME: ctx.home }, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => child.kill(), LOGIN_SHELL_TIMEOUT_MS);
    const output = await new Response(child.stdout).text();
    clearTimeout(timer);
    // rc files may print their own lines: only an absolute path to bun counts
    return output.split("\n").map((line) => line.trim()).find((line) => line.startsWith("/") && posix.basename(line) === "bun") ?? null;
  } catch {
    return null;
  }
}

/** Reads the state; writes nothing. */
export async function readShellPath(ctx: Ctx, deps: ShellPathDeps = {}): Promise<ShellPathView> {
  const file = profilePath(ctx);
  const view = (state: ShellPathState, rest: Partial<ShellPathView> = {}): ShellPathView => ({ state, file, preview: null, manual: null, backup: null, ...rest });
  if ((deps.platform ?? process.platform) !== "darwin") return view("unsupported");
  const record = readShellPathRecord(ctx);
  if (record) {
    const block = findBlock(readFileSync(record.file, "utf8"), BLOCK_ID, "hash")!;
    return view("added", { file: record.file, preview: block.body, backup: record.backup });
  }
  const isOnProcessPath = (ctx.env.PATH ?? "").split(":").filter(Boolean).some((dir) => existsSync(join(dir, "bun")));
  if (isOnProcessPath || (await (deps.findInShell ?? findInLoginShell)(ctx))) return view("on_path");
  const dir = bunInstallDir(ctx);
  if (!existsSync(join(dir, "bun"))) return view("manual", { manual: INSTALL_BUN_COMMAND });
  const line = exportLine(dir);
  // ~/.zprofile does nothing for another shell: that user gets the line to add themselves
  if (!/(^|\/)zsh$/.test(ctx.env.SHELL || "/bin/zsh")) return view("manual", { manual: line });
  return view("can_add", { preview: upsertBlock("", BLOCK_ID, "hash", line).trimEnd(), manual: line });
}

/** Backs the file up, appends the marked block and records it. */
export async function addShellPath(ctx: Ctx, deps: ShellPathDeps = {}): Promise<ShellPathView> {
  const current = await readShellPath(ctx, deps);
  if (current.state === "added" || current.state === "on_path") return current;
  if (current.state !== "can_add") throw new DockError("not_available", `the PATH line cannot be added here${current.manual ? `: ${current.manual}` : ""}`);
  const isFileCreated = !existsSync(current.file);
  const backup = backupFile(current.file, join(ctx.stateDir, "backups", stamp(ctx.now()), "shell-path"));
  const text = isFileCreated ? "" : readFileSync(current.file, "utf8");
  // writeFileSync keeps the file's mode and follows a symlinked dotfile
  writeFileSync(current.file, upsertBlock(text, BLOCK_ID, "hash", current.manual!));
  if (isFileCreated) chmodSync(current.file, 0o644);
  writeJsonAtomic(shellPathRecordPath(ctx), { file: current.file, isFileCreated, backup, at: ctx.now().toISOString() } satisfies ShellPathRecord);
  return readShellPath(ctx, deps);
}

/** Undo and uninstall: removes the marked block only; a file gbrain-dock created goes when nothing else is in it. */
export function removeShellPath(ctx: RecordCtx): { changed: boolean; detail: string } {
  const record = readShellPathRecord(ctx);
  if (record) {
    const rest = removeBlock(readFileSync(record.file, "utf8"), BLOCK_ID, "hash");
    if (record.isFileCreated && !rest.trim()) rmSync(record.file, { force: true });
    else writeFileSync(record.file, rest);
  }
  rmSync(shellPathRecordPath(ctx), { force: true });
  return { changed: !!record, detail: record ? `removed the PATH line from ${record.file}` : "gbrain-dock has no PATH line in a shell file" };
}
