// Repoint AI tools off an old brain: find their gbrain entries on it > back the settings file up > remove only those entries > undo restores the file.
// The new connection itself is written afterwards by the normal harness apply (it skips a gbrain entry it did not write).

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { readJsonObject, readText, readTextToRewrite, stamp, writeJsonAtomic, writeTextAtomic, detectIndent } from "../core/fsutil.ts";
import { claudeEntries, codexEntries, type ToolEntry } from "./brain-discovery.ts";

/** Folder under the state folder that keeps the records of a copy. */
export const IMPORT_FOLDER_NAME = "brain-import";
const LEDGER_FILE_NAME = "brain-repoint.json";
/** Tools agreed to move to the copy while the app's server has no token yet. */
const PENDING_FILE_NAME = "brain-repoint-pending.json";

/** A tool whose gbrain entry runs on the old brain folder. */
export interface ToolOnOldBrain {
  tool: string;
  file: string;
  serverName: string;
}

export interface RepointPlan {
  /** Entries this step can repoint (Claude Code and Codex settings that run gbrain on the old folder). */
  repointable: ToolOnOldBrain[];
  /** Said plainly on screen: tools not detected here are not repointed (omp, pi, Cursor, other profiles, remote entries). */
  isUndetectedToolPossible: true;
}

export interface RepointLedger {
  entries: { tool?: string; file: string; backup: string; hashAfter: string; serverName: string }[];
  doneAt: string;
}

const sameFolder = (a: string | null, b: string) => !!a && resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** Tools (stdio entries) that run gbrain on `oldFolder`. */
export function findToolsOnOldBrain(ctx: Ctx, oldFolder: string): RepointPlan {
  const all: ToolEntry[] = [...claudeEntries(ctx), ...codexEntries(ctx)];
  const repointable = all.filter((entry) => entry.transport === "stdio" && sameFolder(entry.folder, oldFolder)).map(({ tool, file, serverName }) => ({ tool, file, serverName }));
  return { repointable, isUndetectedToolPossible: true };
}

const hashOf = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** Removes the named server block from a Codex config.toml text. */
export function removeCodexServer(text: string, serverName: string): string {
  const blocks = text.split(/^(?=\s*\[)/m);
  const isOwn = (block: string) => new RegExp(`^\\s*\\[mcp_servers\\s*\\.\\s*"?${serverName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"?(\\s*\\.[^\\]]*)?\\]`).test(block);
  return blocks.filter((block) => !isOwn(block)).join("");
}

/** Backup each settings file once, then remove the entries. A file that cannot be read or parsed is left alone and reported. */
export function applyRepoint(ctx: Ctx, tools: ToolOnOldBrain[], ledgerFolder: string): { ledger: RepointLedger; skipped: string[] } {
  const backupFolder = join(ledgerFolder, `repoint-backup-${stamp(ctx.now())}`);
  mkdirSync(backupFolder, { recursive: true });
  const ledger: RepointLedger = { entries: [], doneAt: stamp(ctx.now()) };
  const skipped: string[] = [];
  const backedUp = new Map<string, string>();
  for (const tool of tools) {
    if (!existsSync(tool.file)) {
      skipped.push(`${tool.tool}: settings file is gone`);
      continue;
    }
    let backup = backedUp.get(tool.file);
    if (!backup) {
      backup = join(backupFolder, `${backedUp.size}-${basename(tool.file)}`);
      copyFileSync(tool.file, backup);
      backedUp.set(tool.file, backup);
    }
    if (tool.file.endsWith(".json")) {
      const read = readJsonObject(tool.file);
      const servers = read.state === "ok" ? (read.value.mcpServers as Record<string, unknown> | undefined) : undefined;
      if (read.state !== "ok" || !servers || !(tool.serverName in servers)) {
        skipped.push(`${tool.tool}: entry not found`);
        continue;
      }
      delete servers[tool.serverName];
      writeJsonAtomic(tool.file, read.value, { indent: detectIndent(readText(tool.file)) });
    } else {
      writeTextAtomic(tool.file, removeCodexServer(readTextToRewrite(tool.file) ?? "", tool.serverName));
    }
    ledger.entries.push({ tool: tool.tool, file: tool.file, backup, hashAfter: hashOf(tool.file), serverName: tool.serverName });
  }
  writeJsonAtomic(join(ledgerFolder, LEDGER_FILE_NAME), ledger);
  return { ledger, skipped };
}

export function savePendingRepoint(ledgerFolder: string, tools: ToolOnOldBrain[]): void {
  mkdirSync(ledgerFolder, { recursive: true });
  writeJsonAtomic(join(ledgerFolder, PENDING_FILE_NAME), { tools });
}

export function readPendingRepoint(ledgerFolder: string): ToolOnOldBrain[] {
  const read = readJsonObject(join(ledgerFolder, PENDING_FILE_NAME));
  return read.state === "ok" ? (read.value.tools as ToolOnOldBrain[]) : [];
}

export function clearPendingRepoint(ledgerFolder: string): void {
  rmSync(join(ledgerFolder, PENDING_FILE_NAME), { force: true });
}

/** Each settings file the repoint changed, with the tool it belongs to. */
export function repointedEntries(ledgerFolder: string): { tool: string; file: string }[] {
  const read = readJsonObject(join(ledgerFolder, LEDGER_FILE_NAME));
  const entries = read.state === "ok" ? (read.value as unknown as RepointLedger).entries : [];
  // A record from before the tool was kept: told by the file
  return entries.map((entry) => ({ tool: entry.tool ?? (entry.file.endsWith(".json") ? "claude-code" : "codex"), file: entry.file }));
}

/** The tools whose settings the repoint changed; an undo touches no other. */
export const repointedTools = (ledgerFolder: string): string[] => [...new Set(repointedEntries(ledgerFolder).map((entry) => entry.tool))];

/** Undo: puts the saved settings files back; a file changed by anything since (the new connection, the user) is kept and reported. */
export function undoRepoint(ledgerFolder: string): { restored: string[]; kept: string[] } {
  const read = readJsonObject(join(ledgerFolder, LEDGER_FILE_NAME));
  if (read.state !== "ok") throw new DockError("nothing_to_undo", "no repoint is recorded");
  const ledger = read.value as unknown as RepointLedger;
  const restored: string[] = [];
  const kept: string[] = [];
  for (const entry of ledger.entries) {
    if (existsSync(entry.file) && hashOf(entry.file) !== entry.hashAfter) kept.push(entry.file);
    else {
      copyFileSync(entry.backup, entry.file);
      restored.push(entry.file);
    }
  }
  if (!kept.length) rmSync(join(ledgerFolder, LEDGER_FILE_NAME), { force: true });
  return { restored, kept };
}
