// Spawning the gbrain server child: line-buffered output and PATH with the bundled bun first.

import { dirname } from "node:path";
import { spawnHidden } from "../core/hidden-process.ts";

export interface ChildHandle {
  pid: number;
  exited: Promise<number>;
}

export type SpawnFn = (cmd: string[], opts: { env: Record<string, string>; cwd: string; onOutput: (source: string, text: string) => void }) => ChildHandle;

function pump(stream: ReadableStream<Uint8Array>, source: string, onOutput: (source: string, text: string) => void): void {
  (async () => {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of stream) {
      pending += decoder.decode(chunk, { stream: true });
      const cut = pending.lastIndexOf("\n");
      if (cut >= 0) {
        onOutput(source, pending.slice(0, cut));
        pending = pending.slice(cut + 1);
      }
    }
    if (pending) onOutput(source, pending);
    // A stream error only ends logging for this child; its exit is handled through `exited`.
  })().catch(() => {});
}

export const realSpawn: SpawnFn = (cmd, opts) => {
  const child = spawnHidden(cmd, { env: opts.env, cwd: opts.cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  pump(child.stdout, "gbrain", opts.onOutput);
  pump(child.stderr, "gbrain", opts.onOutput);
  return { pid: child.pid, exited: child.exited };
};

/** Also sets BUN_BE_BUN=1: a bun.exe that is a linked gbrain-dock.exe then acts as bun (a real bun ignores it). */
export function withBunOnPath(env: Record<string, string>, bun: string): Record<string, string> {
  env.BUN_BE_BUN = "1";
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const separator = process.platform === "win32" ? ";" : ":";
  env[key] = env[key] ? `${dirname(bun)}${separator}${env[key]}` : dirname(bun);
  return env;
}
