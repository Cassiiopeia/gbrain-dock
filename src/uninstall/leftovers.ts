// The check after an uninstall: is anything of gbrain-dock still on the PC? Paths from the plan, the login entry,
// tool connection records and processes that run from gbrain-dock's folders.

import { existsSync } from "node:fs";
import type { Ctx } from "../core/context.ts";
import { launchAgentPath, readAutostart, realReg, type RegRunner } from "../core/autostart.ts";
import { hostPlatform } from "../core/platform.ts";
import { listProcessCommandLines } from "../serve/proc.ts";
import { listReceipts } from "../harness/receipts.ts";
import type { UninstallPlanView } from "./plan.ts";

export interface Leftover {
  kind: "path" | "login-entry" | "tool-connection" | "process";
  ref: string;
}

export interface LeftoverDeps {
  exists?: (path: string) => boolean;
  reg?: RegRunner;
  /** Rows of `pid command line`; null when the system list cannot be read. */
  processes?: () => Promise<{ pid: number; commandLine: string }[] | null>;
  /** Paths still held by this very process (the running exe on Windows goes after exit): reported as pending, not as leftovers. */
  pendingPaths?: string[];
}

export interface LeftoverReport {
  leftovers: Leftover[];
  /** Deleted by a helper after this process ends (a running exe cannot delete itself). */
  pending: string[];
  /** False when the process list could not be read, so processes were not checked. */
  isProcessListChecked: boolean;
}

/** The program of the process (start of its command line, quoted on Windows) lives in one of the folders; a shell that only names the folder is not a leftover. */
function isRunFromFolder(commandLine: string, folders: string[]): boolean {
  const program = commandLine.replace(/^"/, "");
  return folders.some((folder) => {
    const start = program.slice(0, folder.length);
    const isSameFolder = hostPlatform.isWindows ? start.toLowerCase() === folder.toLowerCase() : start === folder;
    return isSameFolder && /[\\/]/.test(program.charAt(folder.length));
  });
}

/** What must be gone after this run, by the plan: every delete item that is a path, plus the login entry and (when the state folder went) the tool connection records. */
export async function scanLeftovers(ctx: Ctx, plan: UninstallPlanView, deps: LeftoverDeps = {}): Promise<LeftoverReport> {
  const exists = deps.exists ?? existsSync;
  const pendingPaths = deps.pendingPaths ?? [];
  const leftovers: Leftover[] = [];
  const pending: string[] = [];
  const deletedPaths = plan.deletes.flatMap((item) => (item.path ? item.path.split(", ") : []));
  // A folder that holds something kept (Ollama inside the program folder, the state folder inside a kept home) stays by design
  const keptPaths = plan.keeps.flatMap((item) => (item.path ? [item.path] : []));
  for (const path of deletedPaths) {
    if (!exists(path) || keptPaths.some((kept) => hostPlatform.contains(path, kept))) continue;
    if (pendingPaths.some((held) => hostPlatform.contains(held, path) || hostPlatform.contains(path, held))) pending.push(path);
    else leftovers.push({ kind: "path", ref: path });
  }
  // Login entry: the LaunchAgent file (macOS) or the Run value (Windows)
  if (plan.deletes.some((item) => item.id === "autostart")) {
    const isStillRegistered = hostPlatform.isMac ? exists(launchAgentPath(ctx)) : !!(await readAutostart(ctx, deps.reg ?? realReg).catch(() => null));
    if (isStillRegistered) leftovers.push({ kind: "login-entry", ref: hostPlatform.isMac ? launchAgentPath(ctx) : "Run" });
  }
  // Tool connection records still holding entries mean AI tool files were not restored
  if (plan.deletes.some((item) => item.id === "tool-connections") && exists(ctx.stateDir)) {
    for (const receipt of listReceipts(ctx.stateDir)) leftovers.push({ kind: "tool-connection", ref: `${receipt.harness}` });
  }
  // Processes running from a folder that was deleted (own pid excluded)
  const rows = await (deps.processes ?? listProcessCommandLines)();
  const folders = plan.deletes.filter((item) => item.id === "app" || item.id === "program-folder").flatMap((item) => (item.path ? item.path.split(", ") : []));
  if (rows) {
    for (const row of rows) {
      if (row.pid === process.pid || !isRunFromFolder(row.commandLine, folders)) continue;
      leftovers.push({ kind: "process", ref: `${row.pid} ${row.commandLine.slice(0, 120)}` });
    }
  }
  return { leftovers, pending, isProcessListChecked: rows !== null };
}
