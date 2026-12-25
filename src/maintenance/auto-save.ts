// Automatic saving of Claude Code and Codex conversations: session files are watched by time and size only, a file that
// changed is read once it has been quiet for a minute (at least every five minutes while it keeps growing), and becomes
// the same session page a past-conversation import writes. No model is called here.

import { existsSync, statSync } from "node:fs";
import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { hasSecret } from "../core/secrets.ts";
import type { FetchLike } from "../serve/probes.ts";
import { parseSession } from "./backfill-parse.ts";
import { pageRenderer, type SessionInfo } from "./backfill-page.ts";
import { readSessionMeta, type ProfileSource } from "./backfill-profiles.ts";
import { backfillSource, type SessionRef } from "./backfill-sources/index.ts";
import { isHeldByGbrainCapture, isSameSession, PUT_TIMEOUT_MS } from "./backfill-support.ts";
import { autoSaveProfiles } from "./auto-save-targets.ts";
import { readAutoSaveState, updateAutoSaveState, type OnPeriod } from "./auto-save-state.ts";
import type { McpClient } from "./mcp-client.ts";
import { localMcp } from "./mcp-local.ts";
import { localDate } from "./worklog.ts";

export const TICK_MS = 15_000;
export const QUIET_MS = 60_000;
export const MAX_WAIT_MS = 5 * 60_000;
const PROFILE_REFRESH_MS = 60_000;

export interface AutoSaveDeps {
  /** config.json as saved now. */
  requestCtx: () => Ctx;
  isServerUp?: () => boolean;
  fetch?: FetchLike;
  log?: (line: string) => void;
}

const isSavingOn = (ctx: Ctx) => ctx.config.capture.sessions && ctx.config.capture.autoSave;

const isInside = (periods: readonly OnPeriod[], time: number) => periods.some((period) => time >= Date.parse(period.from) && (!period.to || time < Date.parse(period.to)));

/** How the page writer prints a message time (the "## User (...)" line of the shared template). */
const pageTime = (timestamp: string) => new Date(timestamp).toLocaleString("sv-SE").slice(0, 16);

/** The times of the turns a stored page already holds (an import or an earlier save put them there). */
function storedTurnTimes(page: unknown): Set<string> {
  return new Set([...JSON.stringify(page).matchAll(/## [^\\"#(]*\((\d{4}-\d{2}-\d{2} \d{2}:\d{2})\)/g)].map((match) => match[1]));
}

/** What may be written: messages from while saving was on, and the turns the page holds already. Never what was said while it was off. */
function savableEntries(entries: readonly unknown[], periods: readonly OnPeriod[], stored: ReadonlySet<string>): unknown[] {
  let isStoredTurn = false;
  return entries.filter((entry) => {
    const { timestamp = "", message } = entry as { timestamp?: string; message?: { role?: string } };
    if (message?.role === "user") isStoredTurn = !!timestamp && stored.has(pageTime(timestamp));
    return isStoredTurn || isInside(periods, Date.parse(timestamp));
  });
}

export class AutoSaveService {
  private timer: Timer | undefined;
  private isTicking = false;
  /** When a changed file was first seen still unsaved: the five-minute limit counts from here. */
  private readonly pendingSince = new Map<string, number>();
  private profiles: ProfileSource[] = [];
  private profilesAt = 0;

  constructor(private readonly deps: AutoSaveDeps) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private log(line: string): void {
    this.deps.log?.(line);
  }

  /** One look at the watched folders: opens or closes the on period, then saves the files that are due. */
  async tick(): Promise<void> {
    if (this.isTicking) return;
    this.isTicking = true;
    try {
      const ctx = this.deps.requestCtx();
      const periods = this.followSwitch(ctx);
      if (!isSavingOn(ctx) || !hasSecret(ctx, "mcp-token") || (this.deps.isServerUp && !this.deps.isServerUp())) return;
      await this.saveDueFiles(ctx, periods);
    } catch (error) {
      // A server or folder that is away for a moment: nothing is marked handled, the next tick tries again.
      this.log(`automatic saving failed, tried again shortly: ${errorMessage(error)}`);
    } finally {
      this.isTicking = false;
    }
  }

  private followSwitch(ctx: Ctx): OnPeriod[] {
    const { periods } = readAutoSaveState(ctx);
    const open = periods.find((period) => !period.to);
    if (isSavingOn(ctx) === Boolean(open)) return periods;
    this.profilesAt = 0;
    this.pendingSince.clear();
    const now = ctx.now().toISOString();
    return updateAutoSaveState(ctx, (state) => {
      if (isSavingOn(ctx)) state.periods.push({ from: now, to: null });
      else for (const period of state.periods) period.to ??= now;
    }).periods;
  }

  private async saveDueFiles(ctx: Ctx, periods: OnPeriod[]): Promise<void> {
    const now = ctx.now().getTime();
    if (now - this.profilesAt >= PROFILE_REFRESH_MS) {
      this.profiles = (await autoSaveProfiles(ctx)).watched;
      this.profilesAt = now;
    }
    const onSince = Date.parse(periods[periods.length - 1].from);
    const handled = readAutoSaveState(ctx).files;
    let mcp: McpClient | null = null;
    // Entries of files that are gone (a deleted or cleaned-up session) are dropped, so the state does not grow for ever
    const gone = Object.keys(handled).filter((path) => !existsSync(path));
    if (gone.length) updateAutoSaveState(ctx, (state) => gone.forEach((path) => delete state.files[path]));
    for (const profile of this.profiles) {
      for (const path of backfillSource(profile.tool).sessionFiles(profile.sessionsDir)) {
        let stat;
        try {
          stat = statSync(path);
        } catch {
          // Deleted between listing and reading.
          continue;
        }
        const stamp = `${stat.mtimeMs}:${stat.size}`;
        if (stat.mtimeMs < onSince || handled[path] === stamp) continue;
        const first = this.pendingSince.get(path) ?? now;
        this.pendingSince.set(path, first);
        if (now - stat.mtimeMs < QUIET_MS && now - first < MAX_WAIT_MS) continue;
        if (!isSavingOn(this.deps.requestCtx())) return;
        mcp ??= await localMcp(ctx, ctx.config, this.deps.fetch, PUT_TIMEOUT_MS);
        if (!mcp) return;
        await this.saveFile(ctx, mcp, profile, path, stat, periods);
      }
    }
  }

  /** One session file: written, or noted as having nothing to save. A failure leaves it pending for another five minutes. */
  private async saveFile(ctx: Ctx, mcp: McpClient, profile: ProfileSource, path: string, stat: { size: number; mtimeMs: number }, periods: OnPeriod[]): Promise<void> {
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    try {
      const meta = await readSessionMeta(backfillSource(profile.tool), path, stat.size, stat.mtimeMs);
      const saved = meta ? await this.writePage(ctx, mcp, profile, { profileId: profile.id, tool: profile.tool, slugTool: profile.slugTool, path, size: stat.size, changeStamp: stamp, ...meta, day: localDate(new Date(meta.startedAt)) }, periods) : null;
      updateAutoSaveState(ctx, (state) => {
        state.files[path] = stamp;
        if (!saved) return;
        state.lastSavedAt = ctx.now().toISOString();
        state.partialIds = state.partialIds.filter((id) => id !== saved.sessionId);
        if (saved.isPartial) state.partialIds.push(saved.sessionId);
      });
      this.pendingSince.delete(path);
    } catch (error) {
      // The file stays unhandled and is tried again after the five-minute limit.
      this.pendingSince.set(path, ctx.now().getTime());
      this.log(`automatic saving of one ${profile.slugTool} session failed: ${errorMessage(error)}`);
    }
  }

  private async writePage(ctx: Ctx, mcp: McpClient, profile: ProfileSource, ref: SessionRef, periods: OnPeriod[]): Promise<{ sessionId: string; isPartial: boolean } | null> {
    const session = await parseSession(ref);
    const render = (info: SessionInfo) => pageRenderer(ctx.config)(ref.slugTool, info);
    const whole = render(session);
    if (!whole) return null;
    const existing = await mcp.getPage(whole.slug);
    if (existing && !(await isSameSession(mcp, whole.slug, ref.sessionId))) return null;
    if (!existing && (await isHeldByGbrainCapture(mcp, ref.tool, ref.sessionId, session.startedAt))) return null;
    const stored = existing ? storedTurnTimes(await mcp.callTool("get_page", { slug: whole.slug, include_content: true }, { missingOk: true })) : new Set<string>();
    const entries = savableEntries(session.entries, periods, stored);
    const page = render({ ...session, entries });
    if (!page) return null;
    await mcp.putPage(page.slug, page.content);
    return { sessionId: ref.sessionId, isPartial: entries.length < session.entries.length };
  }
}
