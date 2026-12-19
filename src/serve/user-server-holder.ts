// Who holds the user's own brain: the PGlite lock owner, else (a brain with no lock file: Postgres) the gbrain HTTP server the user already runs.

import { withSavedConfig, type Ctx } from "../core/context.ts";
import { existingGbrainHoldReason } from "../onboarding/existing-gbrain-hold.ts";
import { portOfCommandWords, readBrainHolder, type BrainHolder } from "./brain-holder.ts";
import { listProcessCommandLines, realProcessOps, type ProcessCommandLine } from "./proc.ts";

/** A command line of `gbrain serve --http` (bun .../gbrain/src/cli.ts, or a gbrain executable); null when it is something else. */
function serveHttpWordsOf(commandLine: string): string[] | null {
  const words = commandLine.trim().split(/\s+/);
  const isGbrainProgram = words.some((word) => /(^|[\\/])gbrain(\.exe|\.cmd)?$/i.test(word) || /[\\/]gbrain[\\/]src[\\/]cli\.ts$/i.test(word));
  return isGbrainProgram && words.includes("serve") && words.includes("--http") ? words : null;
}

/** Every running gbrain HTTP server that is not one of ownPids (gbrain-dock's own children never count). */
export function listServeHttpHolders(processes: ProcessCommandLine[], ownPids: number[]): BrainHolder[] {
  const holders: BrainHolder[] = [];
  for (const row of processes) {
    const words = ownPids.includes(row.pid) ? null : serveHttpWordsOf(row.commandLine);
    if (words) holders.push({ pid: row.pid, isServe: true, isHttp: true, port: portOfCommandWords(words) });
  }
  return holders;
}

/** The first of them, or null. */
export const findServeHttpHolder = (processes: ProcessCommandLine[], ownPids: number[]): BrainHolder | null => listServeHttpHolders(processes, ownPids)[0] ?? null;

/**
 * The lock owner when the brain has one; otherwise, only while the user's own gbrain is held, their running server.
 * A gbrain-dock-managed gbrain keeps today's behavior: no process scan.
 */
export async function readBrainHolderOrUserServer(
  ctx: Ctx,
  ownPids: number[],
  deps: { isAlive?: (pid: number) => boolean; listProcesses?: () => Promise<ProcessCommandLine[] | null> } = {},
): Promise<BrainHolder | null> {
  const locked = readBrainHolder(withSavedConfig(ctx), deps.isAlive ?? realProcessOps.isAlive);
  if (locked || !existingGbrainHoldReason(ctx)) return locked;
  const processes = await (deps.listProcesses ?? listProcessCommandLines)();
  return processes ? findServeHttpHolder(processes, ownPids) : null;
}
