import { createHash } from "node:crypto";
// Constants and helpers of the past-conversation import: the pacing and retry limits, the date range, and which errors are worth another try.

import type { BackfillRange } from "../core/contract-backfill.ts";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { errorMessage } from "../core/errors.ts";
import type { FetchLike } from "../serve/probes.ts";
import type { McpClient } from "./mcp-client.ts";
import type { SessionRef } from "./backfill-sources/index.ts";
import { localDate } from "./worklog.ts";

/** A write waits longer than the default 30 s: the server chunks and embeds the page before it answers. */
export const PUT_TIMEOUT_MS = 180_000;
export const MIN_PAUSE_MS = 100;
export const MAX_PAUSE_MS = 2000;
export const WAIT_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
/** This many sessions in a row that gbrain refused: the import stops instead of failing the whole list. */
export const MAX_REFUSED_IN_A_ROW = 10;
/** Tries for one session while the server is up but fails (answers 5xx, is overloaded, times out); then the session counts as failed and the import goes on. */
export const MAX_TRIES = 3;

/** A session file that could not be read or turned into a page (not a problem of gbrain). */
export class SessionReadError extends Error {}
export const SAVE_EVERY_MS = 2000;
export const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface BackfillDeps {
  /** config.json as saved now. */
  requestCtx: () => Ctx;
  /** True while the gbrain server answers; a stopped server (a maintenance step) is waited for. Default: always. */
  isServerUp?: () => boolean;
  fetch?: FetchLike;
  log?: (line: string) => void;
  /** Pause after each written page, in milliseconds: [shortest, longest] (verification runs shorten it). */
  pauseMs?: [number, number];
  /** Waits between tries of one session, in milliseconds (verification runs shorten them). */
  retryWaitMs?: number[];
}

export interface PreviewRequest {
  /** Profile ids to count the totals over; every profile when omitted. */
  profileIds?: string[];
  from?: string | null;
  to?: string | null;
}

export function checkDay(input: unknown, name: string): string | null {
  if (input === undefined || input === null || input === "") return null;
  if (typeof input !== "string" || !DAY.test(input) || Number.isNaN(Date.parse(input))) throw new DockError("bad_request", m("backfill.dayFormat", { name }));
  return input;
}

export function minusDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() - days);
  return localDate(date);
}

/** Retention limit: sessions older than the summaries' retention period would be deleted again right after the import. */
export function retentionFrom(ctx: Ctx): string | null {
  const days = ctx.config.summarize.retentionDays;
  return days > 0 ? minusDays(localDate(ctx.now()), days) : null;
}

export function rangeOf(ctx: Ctx, from: unknown, to: unknown): { range: BackfillRange; retention: string | null } {
  let start = checkDay(from, m("backfill.fromName"));
  const end = checkDay(to, m("backfill.toName"));
  if (start && end && start > end) throw new DockError("bad_request", m("backfill.startAfterEnd"));
  const retention = retentionFrom(ctx);
  if (retention && (!start || start < retention)) start = retention;
  return { range: { from: start, to: end }, retention };
}

export const inRange = (ref: SessionRef, range: BackfillRange) => (!range.from || ref.day >= range.from) && (!range.to || ref.day <= range.to);

/** Gbrain said no for a reason that is not about this page (server down, overloaded, too slow): waiting and trying again can work. */
export function isTemporary(error: unknown): boolean {
  return /fetch failed|ECONN|ConnectionRefused|Unable to connect|socket|HTTP (?:5\d\d|429|408)|timed out|timeout|abort/i.test(errorMessage(error));
}

/** Whether the page under this slug is the session (its text names the session id); a page that cannot be read counts as the same, so a gbrain hiccup never turns into a failure. */
export async function isSameSession(mcp: McpClient, slug: string, sessionId: string): Promise<boolean> {
  try {
    const page = await mcp.callTool("get_page", { slug, include_content: true }, { missingOk: true });
    return page === null || JSON.stringify(page).includes(sessionId);
  } catch {
    // Not readable right now: treated as the same session.
    return true;
  }
}

/** Whether gbrain holds a page under this slug that names the session; a page that is missing or cannot be read does not count. */
export async function pageHoldsSession(mcp: McpClient, slug: string, sessionId: string): Promise<boolean> {
  try {
    const page = await mcp.callTool("get_page", { slug, include_content: true }, { missingOk: true });
    return page !== null && JSON.stringify(page).includes(sessionId);
  } catch {
    // Not readable right now: the write that follows tells whether the page is there.
    return false;
  }
}

/** How one session ended; null when the user stopped the import before it did. */
export type Attempt = { kind: Outcome } | { error: unknown } | null;
export type Outcome = "imported" | "existing" | "empty";

export function titleOf(content: string): string {
  const quoted = content.match(/^title: (".*")$/m)?.[1];
  try {
    return quoted ? (JSON.parse(quoted) as string).replace(/^\[[^\]]+\]\s*/, "") : "";
  } catch {
    // A title that is not valid JSON text: shown as it is below.
    return quoted ?? "";
  }
}

/** The page slug `gbrain transcripts ingest` gives a conversation: a session saved that way is not saved again. */
export function ingestedSlugs(tool: string, sessionId: string, startedAt: string): string[] {
  const hash = createHash("sha256").update(sessionId).digest("hex").slice(0, 12);
  const slug = `conversations/sessions/${new Date(startedAt).toISOString().slice(0, 10)}-${tool}-${hash}`;
  return [slug, `${slug}-p1`];
}

/** Whether gbrain's own transcript capture already holds this conversation. */
export async function isHeldByGbrainCapture(mcp: McpClient, tool: string, sessionId: string, startedAt: string): Promise<boolean> {
  for (const slug of ingestedSlugs(tool, sessionId, startedAt)) if (await mcp.getPage(slug)) return true;
  return false;
}
