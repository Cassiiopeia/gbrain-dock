// Programs started from bun's global folder (a gbrain serve of their own, omp, pi) keep reading files from it.
// A gbrain update that replaces that folder makes them exit with ENOENT and closes their windows, so an automatic update waits for them.

import { locateGbrainPackage } from "../core/gbrain-build.ts";
import type { Ctx } from "../core/context.ts";
import { listProcessCommandLines, type ProcessCommandLine } from "./proc.ts";

/** Comparable form of a path or command line: forward slashes, lower case (Windows paths ignore case). */
function normalizeForMatch(text: string): string {
  return text.replaceAll("\\", "/").toLowerCase();
}

/** Package folder name after node_modules in a command line (`gbrain`, `@scope/pi`), or null when there is none. */
function packageNameIn(normalizedCommandLine: string): string | null {
  return /node_modules\/(@[^/\s]+\/[^/\s]+|[^/\s]+)/.exec(normalizedCommandLine)?.[1] ?? null;
}

/** Names of the running programs whose command line points into the folder; ownPids (this process, the gbrain server it manages) never count. */
export function findSessionsFromFolder(rows: ProcessCommandLine[], folder: string, ownPids: number[]): string[] {
  const prefix = `${normalizeForMatch(folder).replace(/\/+$/, "")}/`;
  const names: string[] = [];
  for (const row of rows) {
    if (ownPids.includes(row.pid)) continue;
    const normalized = normalizeForMatch(row.commandLine);
    if (normalized.includes(prefix)) names.push(packageNameIn(normalized) ?? "a program");
  }
  return [...new Set(names)];
}

/**
 * Why an automatic gbrain update must wait, or null when it may go on.
 * Unreadable process list > "could not check" (not "nobody is running"); no bun global gbrain > null (the update itself reports that).
 */
export async function globalFolderSessionsHold(ctx: Ctx, ownPids: () => number[], list: () => Promise<ProcessCommandLine[] | null> = listProcessCommandLines): Promise<string | null> {
  const location = locateGbrainPackage(ctx);
  if (!location) return null;
  const rows = await list();
  if (!rows) return "could not check which programs run from bun's global folder, so the update waits";
  const names = findSessionsFromFolder(rows, location.globalDir, ownPids());
  if (!names.length) return null;
  return `programs started from bun's global folder are running (${names.join(", ")}); the update replaces that folder and would close them. Close them or press Update yourself`;
}
