import type { BackfillTool } from "../../core/contract-backfill.ts";
import { antigravitySource } from "./antigravity.ts";
import { claudeCodeSource } from "./claude-code.ts";
import { codexSource } from "./codex.ts";
import { ompSource } from "./omp.ts";
import { piSource } from "./pi.ts";
import type { BackfillSource } from "./types.ts";

export type { BackfillSource, ProfileLocation, SessionRef } from "./types.ts";

/** The tools whose past conversations can be imported. */
export const BACKFILL_SOURCES: readonly BackfillSource[] = [ompSource, piSource, claudeCodeSource, codexSource, antigravitySource];

export function backfillSource(id: BackfillTool): BackfillSource {
  const source = BACKFILL_SOURCES.find((candidate) => candidate.id === id);
  if (!source) throw new Error(`unknown backfill tool: ${id}`);
  return source;
}
