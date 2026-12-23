// Who writes into a brain on a server: gbrain lets only the computer that owns its folder publish saves.
// Others queue them, so the person has to be told that a save is waiting and for whom.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { openByUrl } from "./checks.ts";

export interface WriterOwner {
  isOwnedElsewhere: boolean;
  /** Saves taken but not yet written by the owning computer. */
  waitingSaves: number;
}

export const WRITER_IS_HERE: WriterOwner = { isOwnedElsewhere: false, waitingSaves: 0 };

/** The id gbrain gave this computer's brain folder; null before the first write mints it. */
function localWriterId(ctx: Pick<Ctx, "gbrainHome">): string | null {
  const path = join(ctx.gbrainHome, ".gbrain", "persistence", "host.json");
  return existsSync(path) ? ((JSON.parse(readFileSync(path, "utf8")) as { id?: string }).id ?? null) : null;
}

export async function writerOwner(ctx: Pick<Ctx, "gbrainHome">, databaseUrl: string, password: string): Promise<WriterOwner> {
  const hostId = localWriterId(ctx);
  const sql = openByUrl(databaseUrl, password);
  try {
    // A brain without managed persistence has no owner: every computer writes
    const [tables] = await sql`SELECT to_regclass('public.persistence_requests') IS NOT NULL AS "isManaged"`;
    if (!tables.isManaged) return WRITER_IS_HERE;
    const [row] = await sql`
      SELECT count(DISTINCT w.id)::int AS owners, count(r.id) FILTER (WHERE r.state = 'queued')::int AS waiting
      FROM persistence_worktrees w LEFT JOIN persistence_requests r ON r.worktree_id = w.id
      WHERE w.owner_host_id::text IS DISTINCT FROM ${hostId}`;
    return Number(row.owners) > 0 ? { isOwnedElsewhere: true, waitingSaves: Number(row.waiting) } : WRITER_IS_HERE;
  } finally {
    await sql.close();
  }
}
