// Runs under gbrain's own bun: writes the database-only rows into the new built-in brain through gbrain's
// writer protocol (no trigger is switched off), then prints every fact and withdrawal the new brain holds.
// argv: <gbrain src folder> <payload.json>

import { readFileSync } from "node:fs";
import { join } from "node:path";

const [sourceFolder, payloadPath] = process.argv.slice(2);
const load = (path) => import(join(sourceFolder, path));
const { loadConfig, toEngineConfig } = await load("core/config.ts");
const { createEngine } = await load("core/engine-factory.ts");
const { withCoordinatedWrite } = await load("core/persistence/context.ts");

const { facts, withdrawals, embeddingType } = JSON.parse(readFileSync(payloadPath, "utf8"));
const config = toEngineConfig(loadConfig());
const engine = await createEngine(config);
await engine.connect(config);

// Same identity on both sides: the Dock side builds its keys the same way
const factKey = (row) => JSON.stringify([row.source_id, row.visibility, row.entity_slug ?? null, row.fact, row.expired_at != null]);
const readRows = async (table) => (await engine.executeRaw(`SELECT to_jsonb(t)::text AS row FROM ${table} t`)).map(({ row }) => JSON.parse(row));

try {
  const [vector] = await engine.executeRaw(`SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute WHERE attrelid = 'facts'::regclass AND attname = 'embedding'`);
  const columns = (await engine.executeRaw(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'facts' ORDER BY ordinal_position`)).map((column) => column.column_name);

  const newIds = new Map();
  // Rows export and import already brought are matched once each
  const present = new Map();
  for (const row of await readRows("facts")) present.set(factKey(row), [...(present.get(factKey(row)) ?? []), row.id]);

  const inCoordinatedWrite = (row, write) => engine.transaction((tx) => withCoordinatedWrite(tx, [row.source_id], () => write(tx), {
    requestId: null,
    principal: { kind: row.write_principal_kind ?? "local_cli", id: row.write_principal_id ?? "gbrain-dock" },
    trust: { tier: row.trust_tier, origin: row.write_origin ?? null },
  }));

  const missing = [];
  for (const row of facts) {
    const found = present.get(factKey(row))?.shift();
    if (found !== undefined) newIds.set(row.id, found);
    else missing.push(row);
  }
  for (const row of missing) {
    // Write records and takes get other ids in the new brain; a vector of another width is made again by embed
    const carried = { ...row, superseded_by: null, consolidated_into: null, write_request_id: null, last_write_request_id: null };
    if (vector.type !== embeddingType) Object.assign(carried, { embedding: null, embedded_at: null, embedded_text_hash: null, embedding_model: null });
    const names = columns.filter((name) => name !== "id").map((name) => `"${name}"`).join(", ");
    await inCoordinatedWrite(row, async (tx) => {
      const [inserted] = await tx.executeRaw(`INSERT INTO facts (${names}) SELECT ${names} FROM jsonb_populate_record(NULL::facts, $1::text::jsonb) RETURNING id`, [JSON.stringify(carried)]);
      newIds.set(row.id, inserted.id);
    });
  }
  for (const row of missing.filter((fact) => fact.superseded_by != null && newIds.has(fact.superseded_by))) {
    await inCoordinatedWrite(row, (tx) => tx.executeRaw("UPDATE facts SET superseded_by = $1 WHERE id = $2", [newIds.get(row.superseded_by), newIds.get(row.id)]));
  }

  // After the facts: a withdrawal already there would stamp a live row as withdrawn while it is inserted
  for (const row of withdrawals) {
    await engine.executeRaw("INSERT INTO fact_withdrawals SELECT * FROM jsonb_populate_record(NULL::fact_withdrawals, $1::text::jsonb) ON CONFLICT DO NOTHING", [JSON.stringify(row)]);
  }

  console.log(JSON.stringify({ facts: await readRows("facts"), withdrawals: await readRows("fact_withdrawals") }));
} finally {
  await engine.disconnect();
}
