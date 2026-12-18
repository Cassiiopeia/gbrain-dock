// The sessions overview: totals, counts per tool and a filtered page of the sessions gbrain stored.
// A session is summarized when a worklog page exists for it (the same rule the recent-captures list uses).
// Sessions that are no conversation of a person (tool runs, greetings) are left out of every count and list.

import type { Ctx } from "../core/context.ts";
import type { SessionCounts, SessionListItem, SessionsOverview, SessionsQuery, SessionToolCounts } from "../core/sessions-overview.ts";
import { loadConversationRows, worklogKey, worklogsOf, type SessionRow } from "./captures.ts";
import { summaryStamp } from "./summarizer.ts";
import { actionFor } from "../core/failure-reason.ts";
import { isGivenUp, MAX_SESSION_ATTEMPTS, readFailureLedger } from "./summary-failure.ts";
import { localDate, readSessions } from "./worklog.ts";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 200;

const emptyCounts = (): SessionCounts => ({ sessions: 0, summarized: 0, pending: 0, newestAt: null });

function tally(counts: SessionCounts, isSummarized: boolean, capturedAt: number): void {
  counts.sessions++;
  if (isSummarized) counts.summarized++;
  else counts.pending++;
  const at = new Date(capturedAt).toISOString();
  if (counts.newestAt === null || at > counts.newestAt) counts.newestAt = at;
}

function matches(row: SessionRow, isSummarized: boolean, query: SessionsQuery, words: string[]): boolean {
  if (query.tool && row.tool !== query.tool) return false;
  if (query.state === "summarized" && !isSummarized) return false;
  if (query.state === "pending" && isSummarized) return false;
  if (query.from && row.firstDate < query.from) return false;
  if (query.to && row.firstDate > query.to) return false;
  if (!words.length) return true;
  const text = `${row.title} ${row.cwd}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

/** Pending sessions the job gave up on (same text failed on its own several times), with the reason to show. The transcripts are read only when the ledger names such a session. */
function givenUpSessions(ctx: Ctx, root: string, pendingIds: Set<string>): Map<string, { reason: string }> {
  const ledger = readFailureLedger(ctx);
  const candidates = Object.entries(ledger).filter(([id, entry]) => pendingIds.has(id) && entry.attempts >= MAX_SESSION_ATTEMPTS);
  const found = new Map<string, { reason: string }>();
  if (!candidates.length) return found;
  const docs = new Map(readSessions(root, localDate(ctx.now())).map((doc) => [doc.id, doc]));
  for (const [id, entry] of candidates) {
    const doc = docs.get(id);
    if (doc && isGivenUp(ledger, id, summaryStamp(doc.transcript))) found.set(id, { reason: actionFor(entry.kind) });
  }
  return found;
}

export function buildSessionsOverview(ctx: Ctx, query: SessionsQuery = {}): SessionsOverview {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? DEFAULT_LIMIT)));
  const offset = Math.max(0, Math.floor(query.offset ?? 0));
  const loaded = loadConversationRows(ctx);
  const totals = emptyCounts();
  if (!loaded) return { totals, tools: [], items: [], matched: 0, offset, limit };

  const worklogs = worklogsOf(loaded.root);
  const words = (query.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const byTool = new Map<string, SessionToolCounts>();
  const hits: { row: SessionRow; item: SessionListItem }[] = [];
  for (const row of loaded.rows) {
    const key = worklogKey(row);
    const worklog = worklogs.get(`${key.date}/${key.id}`);
    const isSummarized = worklog !== undefined;
    tally(totals, isSummarized, row.capturedAt);
    let tool = byTool.get(row.tool);
    if (!tool) byTool.set(row.tool, (tool = { tool: row.tool, ...emptyCounts() }));
    tally(tool, isSummarized, row.capturedAt);
    if (!matches(row, isSummarized, query, words)) continue;
    hits.push({
      row,
      item: {
        sessionId: row.sessionId,
        tool: row.tool,
        title: row.title,
        cwd: row.cwd || null,
        date: row.firstDate,
        capturedAt: new Date(row.capturedAt).toISOString(),
        cycles: row.cycles,
        isSummarized,
        model: worklog?.model ?? null,
        worklog: worklog ? key : null,
      },
    });
  }
  const pendingIds = new Set(loaded.rows.filter((row) => !worklogs.has(`${worklogKey(row).date}/${worklogKey(row).id}`)).map((row) => row.sessionId));
  const giveUps = givenUpSessions(ctx, loaded.root, pendingIds);
  for (const hit of hits) hit.item.giveUp = giveUps.get(hit.row.sessionId) ?? null;
  hits.sort((a, b) => b.row.capturedAt - a.row.capturedAt);
  const tools = [...byTool.values()].sort((a, b) => b.sessions - a.sessions || a.tool.localeCompare(b.tool));
  return { totals, tools, items: hits.slice(offset, offset + limit).map((hit) => hit.item), matched: hits.length, offset, limit };
}
