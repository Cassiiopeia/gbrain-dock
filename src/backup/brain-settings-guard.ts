// Work on a copy of the brain must leave the settings in use alone: where the database is, is checked afterwards.

import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { brainDir } from "../core/brain.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { writeJsonAtomic } from "../core/fsutil.ts";
import { isCheckCopyDatabase } from "./store.ts";

// Keys of config.json that decide which database is the brain
const DATABASE_KEYS = ["engine", "database_path", "database_url"] as const;

export async function keepingBrainSettings<Result>(ctx: Pick<Ctx, "gbrainHome" | "stateDir">, work: () => Promise<Result>): Promise<Result> {
  const path = join(brainDir(ctx), "config.json");
  const read = () => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const before = read();
  try {
    return await work();
  } finally {
    const after = read();
    if (DATABASE_KEYS.some((key) => after[key] !== before[key])) {
      // Only what our own check did is undone; a change somebody else made stays, and the backup fails
      if (typeof after.database_path !== "string" || !isCheckCopyDatabase(ctx, after.database_path)) {
        throw new DockError("internal", "the brain's database setting changed while the backup was checked; back up again");
      }
      writeJsonAtomic(realpathSync(path), { ...after, ...Object.fromEntries(DATABASE_KEYS.map((key) => [key, before[key]])) }, { private: true });
      throw new DockError("internal", "checking the copy changed where the brain's database is; the setting was put back");
    }
  }
}
