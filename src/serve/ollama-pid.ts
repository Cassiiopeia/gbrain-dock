// The pid file of the Ollama gbrain-dock started (<stateDir>/run/ollama.pid), its log path and the `ollama serve` check.

import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import { runDir } from "./runtime.ts";

export interface OllamaPidRecord {
  pid: number;
  exe: string;
  startedAt: string;
}

export function ollamaLogPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(ctx.stateDir, "logs", "ollama.log");
}

export function ollamaPidPath(ctx: Pick<Ctx, "stateDir">): string {
  return join(runDir(ctx), "ollama.pid");
}

export function readOllamaPid(ctx: Pick<Ctx, "stateDir">): OllamaPidRecord | null {
  const stored = readJsonObject(ollamaPidPath(ctx));
  if (stored.state !== "ok") return null;
  const pid = Number(stored.value.pid);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  return { pid, exe: String(stored.value.exe ?? ""), startedAt: String(stored.value.startedAt ?? "") };
}

export function writeOllamaPid(ctx: Pick<Ctx, "stateDir">, record: OllamaPidRecord): void {
  writeJsonAtomic(ollamaPidPath(ctx), record);
}

export function clearOllamaPid(ctx: Pick<Ctx, "stateDir">): void {
  rmSync(ollamaPidPath(ctx), { force: true });
}

/** True when a command line is an `ollama serve` process. */
export function isOllamaServe(cmdline: string | null): boolean {
  if (!cmdline) return false;
  const lower = cmdline.toLowerCase();
  return lower.includes("ollama") && lower.includes(" serve");
}
