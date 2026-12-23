// The PostgreSQL password of the brain: kept in the OS secret store, handed to gbrain only as PGPASSWORD.
// gbrain writes its database URL into config.json and its migration records, so the URL never carries it.

import { statSync } from "node:fs";
import type { Ctx } from "./context.ts";
import { getSecretSync, secretPath, setSecret, deleteSecret } from "./secrets.ts";

const SECRET_NAME = "database-password" as const;

// Keychain and DPAPI reads start a process: remember the value until the stored file changes.
const cache = new Map<string, { stamp: number; value: string | null }>();

export function databasePassword(ctx: Ctx): string | null {
  const file = secretPath(ctx, SECRET_NAME);
  let stamp: number;
  try {
    stamp = statSync(file).mtimeMs;
  } catch {
    return null; // no file: no PostgreSQL password is stored
  }
  const known = cache.get(file);
  if (known?.stamp === stamp) return known.value;
  const value = getSecretSync(ctx, SECRET_NAME);
  cache.set(file, { stamp, value });
  return value;
}

export function databaseEnv(ctx: Ctx): Record<string, string> {
  const password = databasePassword(ctx);
  return password ? { PGPASSWORD: password } : {};
}

export async function storeDatabasePassword(ctx: Ctx, password: string): Promise<void> {
  cache.clear();
  await setSecret(ctx, SECRET_NAME, password);
}

export function forgetDatabasePassword(ctx: Ctx): void {
  cache.clear();
  deleteSecret(ctx, SECRET_NAME);
}
