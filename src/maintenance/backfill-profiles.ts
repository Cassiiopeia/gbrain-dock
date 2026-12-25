// The AI tool profiles on this PC (found the way the harness connection finds them) and the sessions each holds.
// A file's id and start time are remembered until it changes, so a preview of thousands of sessions stays quick.

import { statSync } from "node:fs";
import { basename } from "node:path";
import type { BackfillProgress, BackfillTool } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { makeHarnessCtx } from "../commands/harness.ts";
import { HARNESSES } from "../harness/registry.ts";
import { isDir } from "../harness/shared.ts";
import { backfillSource, BACKFILL_SOURCES, type BackfillSource, type ProfileLocation, type SessionRef } from "./backfill-sources/index.ts";
import { inRange } from "./backfill-support.ts";
import { localDate } from "./worklog.ts";

/** A profile folder of an AI tool whose sessions folder exists. */
export interface ProfileSource {
  id: string;
  tool: BackfillTool;
  /** Tool name in the page slug and title, as the live capture names it: omp, ompb, pi, claude-code, codex. */
  slugTool: string;
  label: string;
  /** Profile folder. */
  path: string;
  sessionsDir: string;
}

/** The head of a file is read in growing steps: most files say what is needed in the first 16 KB, a Claude Code file with a big first line needs more. */
const HEAD_STEPS = [16 * 1024, 64 * 1024, 256 * 1024, 1024 * 1024];
const READ_BATCH = 16;

export function profileKey(tool: BackfillTool, folder: string): string {
  return `${tool}|${folder.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}`;
}

/** Every profile of the tools in BACKFILL_SOURCES on this PC (home folders and the tools' environment variables). */
export async function discoverBackfillProfiles(ctx: Ctx): Promise<ProfileSource[]> {
  const hctx = await makeHarnessCtx(ctx);
  const found: ProfileSource[] = [];
  const add = (source: BackfillSource, location: ProfileLocation) => {
    const id = profileKey(source.id, location.folder);
    if (found.some((profile) => profile.id === id) || !isDir(location.sessionsDir)) return;
    found.push({ id, tool: source.id, slugTool: location.slugTool, label: `${source.label} (${basename(location.folder)})`, path: location.folder, sessionsDir: location.sessionsDir });
  };
  for (const harness of HARNESSES) {
    const source = BACKFILL_SOURCES.find((candidate) => candidate.harnessId === harness.id);
    if (!source) continue;
    for (const target of harness.detect(hctx)) add(source, source.profile(target.root));
  }
  for (const source of BACKFILL_SOURCES) for (const root of source.extraProfileFolders?.(ctx.home) ?? []) add(source, source.profile(root));
  return found;
}

/** Id and start time of a session: from the head of its file (read further until they show), else from the file name and its modified time. Null when there is no id at all. */
export async function readSessionMeta(source: BackfillSource, path: string, size: number, mtimeMs: number): Promise<{ sessionId: string; startedAt: string } | null> {
  const fileName = basename(path).replace(/\.jsonl$/i, "");
  let found = { sessionId: "", startedAt: "" };
  for (const bytes of HEAD_STEPS) {
    const isWhole = size <= bytes;
    const text = new TextDecoder("utf-8", { fatal: false }).decode(await Bun.file(path).slice(0, bytes).arrayBuffer()).replace(/^\uFEFF/, "");
    const lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
    // The last line of a partial read is cut off.
    if (!isWhole) lines.pop();
    found = source.scanHead(lines);
    const hasAll = Boolean(found.startedAt) && (!source.headNeedsSessionId || Boolean(found.sessionId));
    if (hasAll || isWhole) break;
  }
  const sessionId = source.sessionId(found.sessionId, fileName, path);
  if (!sessionId) return null;
  const startedAt = found.startedAt && !Number.isNaN(Date.parse(found.startedAt)) ? found.startedAt : new Date(mtimeMs).toISOString();
  return { sessionId, startedAt };
}

const metaCache = new Map<string, { signature: string; ref: SessionRef | null }>();

/** The sessions of a profile, each with its id and start time. Unreadable files are left out (listed in `unreadable`). */
export async function listProfileSessions(profile: ProfileSource): Promise<{ refs: SessionRef[]; unreadable: number }> {
  const source = backfillSource(profile.tool);
  const files = source.sessionFiles(profile.sessionsDir);
  const refs: SessionRef[] = [];
  let unreadable = 0;
  for (let at = 0; at < files.length; at += READ_BATCH) {
    await Promise.all(
      files.slice(at, at + READ_BATCH).map(async (path) => {
        let stat;
        try {
          stat = statSync(path);
        } catch {
          // Deleted between listing and reading.
          return;
        }
        const signature = `${stat.mtimeMs}:${stat.size}`;
        let cached = metaCache.get(path);
        if (cached?.signature !== signature) {
          let ref: SessionRef | null = null;
          try {
            const meta = await readSessionMeta(source, path, stat.size, stat.mtimeMs);
            if (meta) ref = { profileId: profile.id, tool: profile.tool, slugTool: profile.slugTool, path, size: stat.size, changeStamp: signature, sessionId: meta.sessionId, startedAt: meta.startedAt, day: localDate(new Date(meta.startedAt)) };
          } catch {
            // Unreadable (locked or removed): counted as unreadable below.
          }
          cached = { signature, ref };
          metaCache.set(path, cached);
        }
        if (cached.ref) refs.push(cached.ref);
        else unreadable++;
      }),
    );
  }
  return { refs, unreadable };
}

/** Sessions to go through: every chosen profile's, in the range, one per session id (the biggest file), newest first. */
export async function collectSessions(ctx: Ctx, progress: BackfillProgress): Promise<SessionRef[]> {
  const profiles = (await discoverBackfillProfiles(ctx)).filter((profile) => progress.profileIds.includes(profile.id));
  const best = new Map<string, SessionRef>();
  for (const profile of profiles) {
    for (const ref of (await listProfileSessions(profile)).refs) {
      const known = best.get(ref.sessionId);
      if (inRange(ref, progress.range) && (!known || ref.size > known.size)) best.set(ref.sessionId, ref);
    }
  }
  return [...best.values()].sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}
