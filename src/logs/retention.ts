// logs.retentionDays: rotated log copies older than that are removed. 0 (default) keeps them until rotation drops them.

import { rmSync } from "node:fs";
import type { Ctx } from "../core/context.ts";
import { loadConfig } from "../core/config.ts";
import { listChain, logSources } from "./sources.ts";

const DAY_MS = 86_400_000;

/** Removes rotated copies past the retention; the live files stay. Returns how many were removed. */
export function pruneOldLogs(ctx: Pick<Ctx, "stateDir">, now: number): number {
  const days = loadConfig(ctx.stateDir).logs.retentionDays;
  if (!days) return 0;
  let removed = 0;
  for (const source of logSources(ctx)) {
    for (const file of listChain(source)) {
      if (file.path === source.path || now - file.mtimeMs <= days * DAY_MS) continue;
      try {
        rmSync(file.path, { force: true });
        removed++;
      } catch {
        // Locked by a writer: the next run tries again.
      }
    }
  }
  return removed;
}
