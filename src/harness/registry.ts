// Harness modules in display order. A new harness = one module added here.
import type { HarnessId, HarnessModule } from "./types.ts";
import { ompModule, piModule } from "./omp.ts";
import { claudeModule } from "./claude.ts";
import { codexModule } from "./codex.ts";
import { antigravityModule } from "./antigravity.ts";
import { cursorModule } from "./cursor.ts";

export const HARNESSES: HarnessModule[] = [ompModule, piModule, claudeModule, codexModule, antigravityModule, cursorModule];

export function getHarness(id: string): HarnessModule | undefined {
  return HARNESSES.find((h) => h.id === (id as HarnessId));
}
