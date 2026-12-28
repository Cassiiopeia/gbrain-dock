// Read-only checks of the target database, run before anything is changed.

import { m } from "../core/i18n.ts";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { isThisComputer } from "./address.ts";
import type { AttachmentRow } from "./move-back-files.ts";
import { SQL } from "bun";
import type { PostgresAddress } from "./address.ts";

export type CheckId = "address" | "login" | "database" | "tls" | "version" | "pgvector" | "rights" | "bypassrls" | "trigger" | "empty";

export interface DatabaseCheck {
  id: CheckId;
  isOk: boolean;
  /** The server's own words, or the found version: shown under the plain sentence. */
  detail: string | null;
  /** SQL a database administrator can run to fix this check. */
  sql: string | null;
}

const EVENT_TRIGGER = "auto_rls_on_create_table";
const CONNECT_TIMEOUT_SECONDS = 10;

export const quoteName = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function triggerSql(user: string): string {
  return [
    "CREATE OR REPLACE FUNCTION public.auto_enable_rls() RETURNS event_trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $f$ DECLARE obj record; BEGIN FOR obj IN SELECT * FROM pg_event_trigger_ddl_commands() WHERE object_type = 'table' AND schema_name = 'public' LOOP EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', obj.object_identity); END LOOP; END; $f$;",
    `ALTER FUNCTION public.auto_enable_rls() OWNER TO ${quoteName(user)};`,
    `CREATE EVENT TRIGGER ${EVENT_TRIGGER} ON ddl_command_end WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') EXECUTE FUNCTION public.auto_enable_rls();`,
  ].join("\n");
}

/** Why a connection failed, as the check it belongs to. */
function connectionFailure(error: unknown): DatabaseCheck {
  const code = String((error as { errno?: unknown; code?: unknown }).errno ?? (error as { code?: unknown }).code ?? "");
  const message = error instanceof Error ? error.message : String(error);
  const id: CheckId = code.startsWith("28") || /password/i.test(message) ? "login"
    : code === "3D000" ? "database"
    : /tls|ssl|certificate/i.test(message) ? "tls"
    : "address";
  return { id, isOk: false, detail: message, sql: null };
}

/** A connection from the password-less URL gbrain stores. */
export function openByUrl(databaseUrl: string, password: string): SQL {
  const url = new URL(databaseUrl);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // A brain set up outside Dock may name no mode: same default as a new address
  const mode = url.searchParams.get("sslmode") ?? (isThisComputer(host) ? "disable" : "require");
  return new SQL({
    adapter: "postgres",
    hostname: host,
    port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)),
    username: decodeURIComponent(url.username),
    password: password || decodeURIComponent(url.password),
    tls: mode === "disable" ? false : { rejectUnauthorized: mode === "verify-full" },
    max: 1,
    connectionTimeout: CONNECT_TIMEOUT_SECONDS,
  });
}

export function openByAddress(address: PostgresAddress, password: string): SQL {
  const tls = address.tls === "off" ? false : { rejectUnauthorized: address.tls === "verify-full" };
  return new SQL({ adapter: "postgres", hostname: address.host, port: address.port, database: address.database, username: address.user, password, tls, max: 1, connectionTimeout: CONNECT_TIMEOUT_SECONDS });
}

/** Size of the database behind a password-less URL: the free space needed to bring it back is derived from it. */
export async function databaseBytes(databaseUrl: string, password: string): Promise<number> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const [size] = await sql`SELECT pg_database_size(current_database())::bigint AS bytes`;
    return Number(size.bytes);
  } finally {
    await sql.close();
  }
}

/**
 * Whether a move was cut off while the target's tables were still being set up: gbrain creates takes.embedding
 * at its default size and resizes it to the chunks' size afterwards, and refuses to continue while they differ.
 */
export async function isTargetHalfSetUp(databaseUrl: string, password: string): Promise<boolean> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const columns = await sql`SELECT format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN ('takes', 'content_chunks') AND a.attname = 'embedding' AND NOT a.attisdropped`;
    return columns.length === 2 && columns[0].type !== columns[1].type;
  } finally {
    await sql.close();
  }
}

/** Every check that can be made; a failed connection ends the list with the reason. */
export async function checkDatabase(address: PostgresAddress, password: string): Promise<DatabaseCheck[]> {
  const sql = openByAddress(address, password);
  const checks: DatabaseCheck[] = [];
  const add = (id: CheckId, isOk: boolean, detail: string | null = null, fix: string | null = null) => checks.push({ id, isOk, detail, sql: isOk ? null : fix });
  try {
    const [server] = await sql`SELECT current_setting('server_version') AS version, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    add("address", true);
    add("login", true);
    add("version", true, server.version);
    const [vector] = await sql`SELECT default_version, installed_version FROM pg_available_extensions WHERE name = 'vector'`;
    const vectorVersion: string | null = vector?.installed_version ?? null;
    // halfvec arrived in pgvector 0.7
    const [major, minor] = (vectorVersion ?? "0.0").split(".").map(Number);
    add("pgvector", major! > 0 || minor! >= 7, vectorVersion ?? m(vector ? "shown.database.vectorNotEnabled" : "shown.database.vectorNotInstalled"), vector ? "CREATE EXTENSION IF NOT EXISTS vector;" : null);
    const [rights] = await sql`SELECT has_database_privilege(current_database(), 'CREATE') AS in_database, has_schema_privilege('public', 'CREATE') AS in_schema`;
    add("rights", rights.in_database && rights.in_schema, null, `GRANT CREATE ON DATABASE ${quoteName(address.database)} TO ${quoteName(address.user)};\nGRANT CREATE ON SCHEMA public TO ${quoteName(address.user)};`);
    add("bypassrls", server.rolsuper || server.rolbypassrls, null, `ALTER ROLE ${quoteName(address.user)} BYPASSRLS;`);
    const triggers = await sql`SELECT 1 FROM pg_event_trigger WHERE evtname = ${EVENT_TRIGGER}`;
    add("trigger", server.rolsuper || triggers.length > 0, null, triggerSql(address.user));
    // Never overwrite: any table already there counts, gbrain's or not
    const [tables] = await sql`SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    add("empty", tables.count === 0, tables.count === 0 ? null : m("shown.database.tables", { count: tables.count }));
  } catch (error) {
    // The failure is the answer: the screen shows which check it belongs to and why
    checks.push(connectionFailure(error));
  } finally {
    await sql.close();
  }
  return checks;
}

/** Pages created or changed after this time: what a copy made then does not hold. */
export async function pagesSince(databaseUrl: string, password: string, since: string): Promise<number> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const [row] = await sql`SELECT count(*)::int AS count FROM pages WHERE deleted_at IS NULL AND updated_at > ${new Date(since)}`;
    return Number(row.count);
  } finally {
    await sql.close();
  }
}

/** How many pages the gbrain brain in this database holds; null when what is there is not a brain. */
export async function brainPages(databaseUrl: string, password: string): Promise<number | null> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const [tables] = await sql`SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('pages', 'sources', 'content_chunks')`;
    if (tables.count !== 3) return null;
    const [row] = await sql`SELECT count(*)::int AS count FROM pages WHERE deleted_at IS NULL`;
    return Number(row.count);
  } finally {
    await sql.close();
  }
}

/** gbrain's own number for how a brain's database is built; null when the brain does not say. */
export async function brainSchemaVersion(databaseUrl: string, password: string): Promise<number | null> {
  const sql = openByUrl(databaseUrl, password);
  try {
    const [row] = await sql`SELECT value FROM config WHERE key = 'version'`;
    return Number(row?.value) || null;
  } catch {
    return null;
  } finally {
    await sql.close();
  }
}

/** Whether attaching rebuilds the brain's database: gbrain migrates an older one to its own version as it connects. */
export function schemaChangeOnAttach(brainVersion: number | null, gbrainCli: string | null): "will" | "none" | "unknown" {
  if (!brainVersion || !gbrainCli) return "unknown";
  const folder = join(dirname(gbrainCli), "core", "schema-migrations");
  const versions = existsSync(folder) ? readdirSync(folder).flatMap((name) => /^v(\d+)-/.exec(name)?.[1] ?? []).map(Number) : [];
  return !versions.length ? "unknown" : Math.max(...versions) > brainVersion ? "will" : "none";
}

/** Every attached file of the brain (gbrain's own listing stops at 100). Read-only. */
export async function listAttachmentRows(databaseUrl: string, password: string): Promise<AttachmentRow[]> {
  const sql = openByUrl(databaseUrl, password);
  try {
    return (await sql`SELECT storage_path, filename, page_slug, source_id FROM files ORDER BY id`) as AttachmentRow[];
  } finally {
    await sql.close();
  }
}
