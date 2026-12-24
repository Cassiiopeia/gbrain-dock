// Facts saved without a page and the records of forgotten facts live only in the database: export and import
// bring neither. Read from PostgreSQL, written into the new brain, and counted there row by row.

import { dirname, join } from "node:path";
import { DockError } from "../core/contract.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import type { GbrainRunner } from "../core/gbrain.ts";
import carryScript from "./carry-into-brain.mjs" with { type: "text" };
import { openByUrl } from "./checks.ts";

const CARRY_TIMEOUT_MS = 60 * 60 * 1000;

export interface FactRow {
  source_id: string;
  visibility: string;
  entity_slug: string | null;
  fact: string;
  expired_at: string | null;
}

export interface WithdrawalRow {
  source_id: string;
  visibility: string;
  subject: string;
  fact_hash: string;
}

export interface DatabaseOnlyRows {
  facts: FactRow[];
  withdrawals: WithdrawalRow[];
  /** Column type of facts.embedding: a vector fits only a column of the same width */
  embeddingType: string;
}

/** How many of the rows read from PostgreSQL there are, or are found in the new brain */
export interface CarriedCounts {
  factRecords: number;
  withdrawalRecords: number;
}

export async function readDatabaseOnlyRows(databaseUrl: string, password: string): Promise<DatabaseOnlyRows> {
  const sql = openByUrl(databaseUrl, password);
  try {
    // As JSON text so the timestamps keep their microseconds and vectors stay readable
    const facts = (await sql`SELECT to_jsonb(f)::text AS row FROM facts f ORDER BY f.id`) as { row: string }[];
    const withdrawals = (await sql`SELECT to_jsonb(w)::text AS row FROM fact_withdrawals w`) as { row: string }[];
    const [vector] = (await sql`SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = 'facts'::regclass AND attname = 'embedding'`) as { type: string }[];
    return { facts: facts.map(({ row }) => JSON.parse(row) as FactRow), withdrawals: withdrawals.map(({ row }) => JSON.parse(row) as WithdrawalRow), embeddingType: vector!.type };
  } finally {
    await sql.close();
  }
}

const factKey = (row: FactRow) => JSON.stringify([row.source_id, row.visibility, row.entity_slug ?? null, row.fact, row.expired_at != null]);
const withdrawalKey = (row: WithdrawalRow) => JSON.stringify([row.source_id, row.visibility, row.subject, row.fact_hash]);

/** How many of the wanted keys are in the other list, each row there used once */
function countFound(wanted: string[], there: string[]): number {
  const left = new Map<string, number>();
  for (const key of there) left.set(key, (left.get(key) ?? 0) + 1);
  return wanted.filter((key) => {
    const count = left.get(key) ?? 0;
    left.set(key, count - 1);
    return count > 0;
  }).length;
}

/** Writes the rows into the built-in brain (the gbrain server must be stopped) and counts what arrived. */
export async function carryDatabaseOnlyRows(runner: GbrainRunner, rows: DatabaseOnlyRows, stageDir: string): Promise<CarriedCounts> {
  const where = runner.locate();
  if (!where) throw new DockError("internal", "gbrain is not installed");
  const script = join(stageDir, "carry-into-brain.mjs");
  const payload = join(stageDir, "database-only-rows.json");
  writeTextAtomic(script, carryScript, { private: true });
  writeTextAtomic(payload, JSON.stringify(rows), { private: true });
  const run = await runner.run([dirname(where.cli), payload], { script, timeoutMs: CARRY_TIMEOUT_MS });
  const found = run.json as { facts?: FactRow[]; withdrawals?: WithdrawalRow[] } | null;
  // No answer is not zero rows: without a count the move does not go on
  if (run.exitCode !== 0 || !found?.facts || !found.withdrawals) throw new DockError("internal", `facts and withdrawal records could not be carried: ${run.stderr.trim().split("\n")[0] || `ended with code ${run.exitCode}`}`);
  return {
    factRecords: countFound(rows.facts.map(factKey), found.facts.map(factKey)),
    withdrawalRecords: countFound(rows.withdrawals.map(withdrawalKey), found.withdrawals.map(withdrawalKey)),
  };
}
