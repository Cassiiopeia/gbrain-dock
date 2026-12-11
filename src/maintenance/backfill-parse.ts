// The conversation of one session file, read by the adapter of its tool.

import type { SessionInfo } from "./backfill-page.ts";
import { backfillSource, type SessionRef } from "./backfill-sources/index.ts";

export function parseSession(ref: SessionRef): Promise<SessionInfo> {
  return backfillSource(ref.tool).parse(ref);
}
