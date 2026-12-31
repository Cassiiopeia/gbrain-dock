// Who holds the user's own brain: the PGlite lock owner; for a Postgres brain, a running gbrain HTTP server that this home's AI tools use.

import { inspectBrain } from "../core/brain.ts";
import { DEFAULT_CONFIG } from "../core/config.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { claudeEntries, codexEntries } from "../onboarding/brain-discovery.ts";
import { existingGbrainHoldReason } from "../onboarding/existing-gbrain-hold.ts";
import { portOfCommandWords, readBrainHolder, type BrainHolder } from "./brain-holder.ts";
import { listProcessCommandLines, realProcessOps, type ProcessCommandLine } from "./proc.ts";

/** A command line of `gbrain serve --http` (bun .../gbrain/src/cli.ts, or a gbrain executable); null when it is something else. */
function serveHttpWordsOf(commandLine: string): string[] | null {
  // A quoted part is one word without its quotes (Windows keeps them in the command line)
  const words = (commandLine.match(/(?:"[^"]*"|[^\s"])+/g) ?? []).map((word) => word.replaceAll('"', ""));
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

/** Ports on this PC that this home's AI tools name in a gbrain entry. */
function toolEntryPorts(ctx: Ctx): Set<number> {
  const ports = new Set<number>();
  for (const entry of [...claudeEntries(ctx), ...codexEntries(ctx)]) {
    const local = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i.exec(entry.host ?? "");
    if (local) ports.add(Number(local[1]));
  }
  return ports;
}

/**
 * The lock owner when the brain has one; otherwise, only while the user's own gbrain is held on Postgres, their running server.
 * A gbrain-dock-managed gbrain keeps today's behavior: no process scan.
 */
export async function readBrainHolderOrUserServer(
  ctx: Ctx,
  ownPids: number[],
  deps: { isAlive?: (pid: number) => boolean; listProcesses?: () => Promise<ProcessCommandLine[] | null> } = {},
): Promise<BrainHolder | null> {
  const saved = withSavedConfig(ctx);
  const locked = readBrainHolder(saved, deps.isAlive ?? realProcessOps.isAlive);
  // PGlite allows one opener and records it in the lock, so a free lock means no running server has this brain
  if (locked || !existingGbrainHoldReason(ctx) || inspectBrain(saved).engine !== "postgres") return locked;
  // A command line does not say which brain a server opened; only a server this home's tools call is known to be this one
  const ports = toolEntryPorts(saved);
  const processes = ports.size ? await (deps.listProcesses ?? listProcessCommandLines)() : null;
  return listServeHttpHolders(processes ?? [], ownPids).find((holder) => ports.has(holder.port ?? DEFAULT_CONFIG.port)) ?? null;
}
