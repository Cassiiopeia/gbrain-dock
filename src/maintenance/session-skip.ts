// Stored sessions that are no conversation of a person: the rules of the shared core (backfill-page.ts) applied to the pages gbrain holds.

import type { AppConfig } from "../core/config.ts";
import type { Ctx } from "../core/context.ts";
import type { SessionSkipReason } from "../core/sessions-overview.ts";
import { sessionCore } from "./backfill-page.ts";
import type { SessionRow } from "./captures.ts";
import { readKeptSessions } from "./session-keep.ts";
import { localDate, readSessionPages, type SessionDoc } from "./worklog.ts";

/** Why a stored session is skipped, or null when it is a conversation (or the setting is off). */
export function skipReasonOfStoredSession(config: AppConfig, session: Pick<SessionDoc, "cwd" | "transcript">): SessionSkipReason | null {
  if (!config.capture.shouldSkipNonConversations) return null;
  const core = sessionCore(config);
  return core.sessionSkipReason(session.cwd, core.storedPageUserTexts(session.transcript));
}

/** The verdict of each session by root and id; it holds while the session's pages keep their time and size. */
const verdictCache = new Map<string, { signature: string; reason: SessionSkipReason | null }>();

function pagesSignature(row: SessionRow): string {
  return row.pages.map((page) => `${page.slug}:${page.mtime}:${page.size}`).sort().join("|");
}

function readVerdict(ctx: Ctx, root: string, row: SessionRow): SessionSkipReason | null {
  const session = readSessionPages(root, row.pages.map((page) => page.slug), localDate(ctx.now()));
  return session ? skipReasonOfStoredSession(ctx.config, session) : null;
}

/** The sessions among the rows that are no conversation of a person, by session id. Page bodies are read only for a session that is new or changed. */
export function skipReasonsOfRows(ctx: Ctx, root: string, rows: readonly SessionRow[]): Map<string, SessionSkipReason> {
  const skipped = new Map<string, SessionSkipReason>();
  if (!ctx.config.capture.shouldSkipNonConversations) return skipped;
  const kept = readKeptSessions(ctx);
  for (const row of rows) {
    if (kept.has(row.sessionId)) continue;
    const key = `${root}\n${row.sessionId}`;
    const signature = pagesSignature(row);
    let verdict = verdictCache.get(key);
    if (verdict?.signature !== signature) {
      try {
        verdict = { signature, reason: readVerdict(ctx, root, row) };
      } catch {
        // A page vanished or is unreadable between the listing and the read: it counts as a conversation now and is read again next time (nothing is hidden on a guess).
        continue;
      }
      verdictCache.set(key, verdict);
    }
    if (verdict.reason) skipped.set(row.sessionId, verdict.reason);
  }
  return skipped;
}
