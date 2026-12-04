// Harness modules in display order. A new harness = one module added here.
import type { HarnessId, HarnessModule } from "./types.ts";
import { ompModule, piModule } from "./omp.ts";
import { claudeModule } from "./claude.ts";
import { codexModule } from "./codex.ts";
import { cursorModule } from "./cursor.ts";

export const HARNESSES: HarnessModule[] = [ompModule, piModule, claudeModule, codexModule, cursorModule];

export function getHarness(id: string): HarnessModule | undefined {
  return HARNESSES.find((h) => h.id === (id as HarnessId));
}
