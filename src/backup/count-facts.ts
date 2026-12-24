// Every fact row of a built-in brain, for the counts a backup stores and a restore is checked against.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { writeTextAtomic } from "../core/fsutil.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import countScript from "./count-facts.mjs" with { type: "text" };

const COUNT_TIMEOUT_MS = 10 * 60 * 1000;

/** Null when this gbrain cannot be asked: the caller then counts as earlier versions did. */
export async function countFactRows(runner: GbrainRunner): Promise<number | null> {
  const where = runner.locate();
  if (!where) return null;
  const folder = mkdtempSync(join(tmpdir(), "gbrain-dock-count-"));
  try {
    const script = join(folder, "count-facts.mjs");
    writeTextAtomic(script, countScript, { private: true });
    const run = await runner.run([dirname(where.cli)], { script, timeoutMs: COUNT_TIMEOUT_MS });
    const facts = (run.json as { facts?: unknown } | null)?.facts;
    return run.exitCode === 0 && Number.isInteger(facts) ? (facts as number) : null;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
