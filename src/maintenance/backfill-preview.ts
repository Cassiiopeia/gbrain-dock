// The preview of a past-conversation import: what each profile holds and what an import would bring in.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { BackfillPreview } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { hasSecret } from "../core/secrets.ts";
import { inRange, ingestedSlugs, rangeOf, type PreviewRequest } from "./backfill-support.ts";
import { discoverBackfillProfiles, listProfileSessions, type ProfileSource } from "./backfill-profiles.ts";
import type { SessionRef } from "./backfill-sources/index.ts";
import { hasGrownSinceImport, type SessionStamps } from "./backfill-state.ts";
import { loadSessionRows } from "./captures.ts";
import { countOffTimeSessions } from "./off-time.ts";
import { readAutoSaveState } from "./auto-save-state.ts";
import { contentRoot } from "./worklog-files.ts";

/** Where gbrain keeps pages on disk; null while it has written none. */
function storedPagesRoot(ctx: Ctx): string | null {
  try {
    return contentRoot(ctx);
  } catch (error) {
    // No content folder yet: nothing is stored, so nothing is there to skip.
    if (error instanceof DockError && error.code === "worklog_no_content") return null;
    throw error;
  }
}

export async function buildPreview(ctx: Ctx, request: PreviewRequest, stamps: SessionStamps): Promise<BackfillPreview> {
  const { range, retention } = rangeOf(ctx, request.from, request.to);
  const profiles = await discoverBackfillProfiles(ctx);
  const existingIds = new Set(loadSessionRows(ctx)?.rows.map((row) => row.sessionId));
  const scanned: { profile: ProfileSource; refs: SessionRef[] }[] = [];
  for (const profile of profiles) scanned.push({ profile, refs: (await listProfileSessions(profile)).refs });
  const selected = new Set(request.profileIds ?? profiles.map((profile) => profile.id));
  const unique = new Map<string, SessionRef>();
  for (const { profile, refs } of scanned) {
    if (!selected.has(profile.id)) continue;
    for (const ref of refs) if (inRange(ref, range) && (unique.get(ref.sessionId)?.size ?? -1) < ref.size) unique.set(ref.sessionId, ref);
  }
  // gbrain's own capture stores under other names: those count as already there too
  const root = storedPagesRoot(ctx);
  if (root) {
    for (const ref of scanned.flatMap((scan) => scan.refs)) {
      if (ingestedSlugs(ref.tool, ref.sessionId, ref.startedAt).some((slug) => existsSync(join(root, `${slug}.md`)))) existingIds.add(ref.sessionId);
    }
  }
  // Pages that leave turns out still have something to bring in
  for (const id of readAutoSaveState(ctx).partialIds) existingIds.delete(id);
  // So does a conversation that went on after it was imported
  for (const ref of unique.values()) if (hasGrownSinceImport(ref, stamps.imported)) existingIds.delete(ref.sessionId);
  const existing = [...unique.keys()].filter((id) => existingIds.has(id)).length;
  const empty = [...unique.values()].filter((ref) => !existingIds.has(ref.sessionId) && stamps.empty[ref.sessionId] === ref.changeStamp).length;
  const offTimeSessions = await countOffTimeSessions(ctx, [...unique.values()].filter((ref) => !existingIds.has(ref.sessionId)));
  return {
    range,
    offTimeSessions,
    retentionFrom: retention,
    isReady: hasSecret(ctx, "mcp-token"),
    isCaptureOn: ctx.config.capture.sessions,
    totals: { sessions: unique.size, existing, pending: unique.size - existing - empty, empty },
    profiles: scanned.map(({ profile, refs }) => {
      const days = refs.map((ref) => ref.day).sort();
      const own = refs.filter((ref) => inRange(ref, range));
      return {
        id: profile.id,
        tool: profile.tool,
        label: profile.label,
        path: profile.path,
        sessions: own.length,
        existing: own.filter((ref) => existingIds.has(ref.sessionId)).length,
        total: refs.length,
        oldest: days[0] ?? null,
        newest: days[days.length - 1] ?? null,
      };
    }),
  };
}
