// Things the person made that export and import leave in PostgreSQL. Read-only: one key per live item.

import { createHash } from "node:crypto";
import type { openByUrl } from "./checks.ts";

type Sql = ReturnType<typeof openByUrl>;

/** Skills a new brain ships with; only those added on top are the person's. */
const BUILT_IN_SKILLS = ["brain-router", "memory-care", "memory-recall"];

/** kind > keys of the live items. Unpinned, closed, removed and deleted rows are not items. A missing table has none. */
export async function readOwnedItems(sql: Sql, tables: ReadonlySet<string>): Promise<Record<string, string[]>> {
  const keys = async (table: string, query: () => PromiseLike<unknown>) => (tables.has(table) ? ((await query()) as { key: string }[]).map((row) => row.key) : []);
  return {
    pinnedQuestions: await keys("pinned_questions", () => sql`SELECT id::text AS key FROM pinned_questions WHERE state <> 'archived' ORDER BY 1`),
    openLoops: await keys("open_loops", () => sql`SELECT id::text AS key FROM open_loops WHERE status IN ('open', 'stale') ORDER BY 1`),
    mutedSenders: await keys("loop_suppressions", () => sql`SELECT concat_ws('|', source_id, kind, value) AS key FROM loop_suppressions ORDER BY 1`),
    accessRules: await keys("access_rules", () => sql`SELECT concat_ws('|', source_id, rule_id, prefix, readable_by::text) AS key FROM access_rules ORDER BY 1`),
    members: [
      ...(await keys("access_groups", () => sql`SELECT 'group|' || id AS key FROM access_groups ORDER BY 1`)),
      ...(await keys("access_members", () => sql`SELECT 'member|' || id AS key FROM access_members WHERE tombstoned_at IS NULL ORDER BY 1`)),
    ],
    skills: await keys("shared_skill_heads", () => sql`SELECT concat_ws('|', source_id, pack_id, name, revision::text) AS key FROM shared_skill_heads
      WHERE NOT deleted AND NOT name = ANY(string_to_array(${BUILT_IN_SKILLS.join(",")}, ',')) ORDER BY 1`),
  };
}

/** Changes whenever an item is added, removed or replaced, so an old yes cannot cover a new list; null with no items. */
export function confirmationOf(owned: Record<string, string[]>): string | null {
  const filled = Object.entries(owned).filter(([, keys]) => keys.length);
  return filled.length ? createHash("sha256").update(JSON.stringify(filled)).digest("hex").slice(0, 16) : null;
}
