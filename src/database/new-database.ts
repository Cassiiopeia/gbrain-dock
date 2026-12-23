// A second move to PostgreSQL meets the database the first one filled: a fresh one is made beside it.
// Only CREATE is ever run here; Dock empties and drops nothing.

import { SQL } from "bun";
import type { PostgresAddress } from "./address.ts";
import { openByAddress, quoteName, triggerSql } from "./checks.ts";

export interface NewDatabase {
  database: string;
  isCreated: boolean;
  /** For an administrator, when this user may not create a database. */
  sql: string | null;
}

/** gbrain_20261223, then gbrain_20261223_2, ... */
function freeName(taken: Set<string>, today: Date): string {
  const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((part) => String(part).padStart(2, "0")).join("");
  for (let number = 1; ; number++) {
    const name = number === 1 ? `gbrain_${day}` : `gbrain_${day}_${number}`;
    if (!taken.has(name)) return name;
  }
}

/** The extension and the trigger in the database just made, as far as this user's rights go. */
async function prepare(address: PostgresAddress, password: string, isSuperuser: boolean): Promise<void> {
  const sql: SQL = openByAddress(address, password);
  try {
    await sql.unsafe("CREATE EXTENSION IF NOT EXISTS vector");
    if (isSuperuser) await sql.unsafe(triggerSql(address.user));
  } catch {
    // The check that follows names what is missing, with the SQL for an administrator
  } finally {
    await sql.close();
  }
}

export async function createFreshDatabase(address: PostgresAddress, password: string, today: Date): Promise<NewDatabase> {
  const sql = openByAddress(address, password);
  try {
    const [role] = await sql`SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user`;
    const rows = (await sql`SELECT datname FROM pg_database`) as { datname: string }[];
    const database = freeName(new Set(rows.map((row) => row.datname)), today);
    const statement = `CREATE DATABASE ${quoteName(database)}`;
    if (!role.rolsuper && !role.rolcreatedb) return { database, isCreated: false, sql: `${statement} OWNER ${quoteName(address.user)};` };
    await sql.unsafe(statement);
    await prepare({ ...address, database }, password, role.rolsuper);
    return { database, isCreated: true, sql: null };
  } finally {
    await sql.close();
  }
}
