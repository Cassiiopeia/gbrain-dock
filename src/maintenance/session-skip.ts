// Stored sessions that are no conversation of a person: the rules of the shared core (backfill-page.ts) applied to the pages gbrain holds.

import type { AppConfig } from "../core/config.ts";
import type { SessionSkipReason } from "../core/sessions-overview.ts";
import { sessionCore } from "./backfill-page.ts";
import type { SessionDoc } from "./worklog.ts";

/** Why a stored session is skipped, or null when it is a conversation (or the setting is off). */
export function skipReasonOfStoredSession(config: AppConfig, session: Pick<SessionDoc, "cwd" | "transcript">): SessionSkipReason | null {
  if (!config.capture.shouldSkipNonConversations) return null;
  const core = sessionCore(config);
  return core.sessionSkipReason(session.cwd, core.storedPageUserTexts(session.transcript));
}
