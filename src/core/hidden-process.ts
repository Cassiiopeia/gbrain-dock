// The one place that starts child processes: background work never shows a window and has no stdin to wait on.
// Windows: windowsHide (no console window). macOS and Linux: nothing opens Terminal or a dialog host.

import { spawn as startNodeProcess, type ChildProcess, type SpawnOptions } from "node:child_process";

export type { ChildProcess };

/** Background work (probes, gbrain, bun, ollama, updates): no window; stdin closed unless the caller passes input. */
export const spawnHidden = ((cmd: string[], options: Record<string, unknown> = {}) => Bun.spawn(cmd, { stdin: "ignore", ...options, windowsHide: true })) as typeof Bun.spawn;

export const spawnHiddenSync = ((cmd: string[], options: Record<string, unknown> = {}) => Bun.spawnSync(cmd, { stdin: "ignore", ...options, windowsHide: true })) as typeof Bun.spawnSync;

/** Work that must outlive the caller (the update helper, the shell hand-over): hidden, detached, no stdio unless given. */
export function spawnDetachedHidden(command: string, args: string[], options: SpawnOptions = {}): ChildProcess {
  return startNodeProcess(command, args, { stdio: "ignore", ...options, detached: true, windowsHide: true });
}

/**
 * A window the user asked to see (the management window, Explorer): detached and NOT hidden.
 * windowsHide would also hide the window itself (its SW_HIDE start flag), so only use this for such launches.
 */
export function spawnShownWindow(command: string, args: string[], options: SpawnOptions = {}): ChildProcess {
  return startNodeProcess(command, args, { stdio: "ignore", ...options, detached: true, windowsHide: false });
}

/** A dialog the caller waits for (message box, update question): shown, stdin closed, ends after the caller's timeout. */
export const spawnShownWindowSync = ((cmd: string[], options: Record<string, unknown> = {}) => Bun.spawnSync(cmd, { stdin: "ignore", ...options })) as typeof Bun.spawnSync;
