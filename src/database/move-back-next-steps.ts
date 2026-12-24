// What the person can run to settle a blocking item, with the names filled in. Read-only: nothing is settled here.

import type { openByUrl } from "./checks.ts";

type Sql = ReturnType<typeof openByUrl>;

const RUN = "gbrain-dock exec -- gbrain";
/** Skills a new brain ships with; only those added on top are the person's. */
export const BUILT_IN_SKILLS = ["brain-router", "memory-care", "memory-recall"];

/** Names come from the database and end up in a terminal: anything but a plain word is single-quoted. */
function quoted(value: string): string {
  return /^[A-Za-z0-9._:/@-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

/** kind > commands, only for kinds a person can settle. A table that does not exist yet has nothing to settle. */
export async function readNextSteps(sql: Sql, tables: ReadonlySet<string>): Promise<Record<string, string[]>> {
  const rows = async <Row>(table: string, query: () => PromiseLike<unknown>) => (tables.has(table) ? ((await query()) as Row[]) : []);

  const questions = await rows<{ source_id: string; slug: string }>("pinned_questions", () => sql`SELECT source_id, slug FROM pinned_questions WHERE state <> 'archived' ORDER BY id`);
  const loops = await rows<{ id: string }>("open_loops", () => sql`SELECT id::text AS id FROM open_loops WHERE status IN ('open', 'stale') ORDER BY id`);
  const mutes = await rows<{ source_id: string; kind: string; value: string }>("loop_suppressions", () => sql`SELECT source_id, kind, value FROM loop_suppressions ORDER BY id`);
  const rules = await rows<{ source_id: string; rule_id: string }>("access_rules", () => sql`SELECT source_id, rule_id FROM access_rules ORDER BY 1, 2`);
  // A removed member stays as a tombstone row; only the others are still to be removed
  const members = await rows<{ id: string }>("access_members", () => sql`SELECT id FROM access_members WHERE tombstoned_at IS NULL ORDER BY id`);
  const groups = await rows<{ id: string }>("access_groups", () => sql`SELECT id FROM access_groups ORDER BY id`);
  const skills = await rows<{ source_id: string; pack_id: string; name: string; revision: string }>(
    "shared_skill_heads",
    () => sql`SELECT source_id, pack_id, name, revision::text AS revision FROM shared_skill_heads WHERE NOT deleted ORDER BY name`,
  );

  // Removing a folder rule widens access, so gbrain holds it until "access apply", which prints the approval line
  const applies = [...new Set(rules.map((rule) => rule.source_id))].map((source) => `${RUN} access apply --source ${quoted(source)}`);
  return {
    pinnedQuestions: questions.map((item) => `${RUN} questions unpin ${quoted(`${item.source_id}:${item.slug}`)} --brain host`),
    openLoops: loops.map((item) => `${RUN} loops done ${item.id}`),
    mutedSenders: mutes.map((item) => `${RUN} loops unmute ${quoted(item.kind)} ${quoted(item.value)} --source ${quoted(item.source_id)}`),
    accessRules: [...rules.map((rule) => `${RUN} access rule rm ${quoted(rule.rule_id)} --source ${quoted(rule.source_id)} --yes`), ...applies],
    members: [...groups.map((group) => `${RUN} access group rm ${quoted(group.id)} --yes`), ...members.map((member) => `${RUN} access member rm ${quoted(member.id)} --yes`)],
    skills: skills
      .filter((skill) => !BUILT_IN_SKILLS.includes(skill.name))
      .map((skill) => `${RUN} call delete_skill ${quoted(JSON.stringify({ source_id: skill.source_id, pack_id: skill.pack_id, name: skill.name, expected_revision: skill.revision }))}`),
  };
}
