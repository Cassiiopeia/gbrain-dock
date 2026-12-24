// What gbrain holds, for the memory screen: search and newest-first listing of pages, the facts agents saved, one page's
// text, and deleting one page or one fact. Everything goes through the gbrain MCP; nothing is read from disk.

import { errorMessage } from "../core/errors.ts";
import { randomUUID } from "node:crypto";
import { DockError } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { MEMORY_LIMITS, type MemoryDeleteRequest, type MemoryDeleteResult, type MemoryFilter, type MemoryItem, type MemoryList, type MemoryListParams, type MemoryMode, type MemoryPage } from "../core/contract-memory.ts";
import type { McpClient } from "./mcp-client.ts";
import { cleanTitle, hintOf, kindOf, queryWords, snippetOf, unquote, WRITE_SOURCE } from "./memory-text.ts";

const FILTERS: MemoryFilter[] = ["all", "worklog", "session", "doc", "note", "fact"];
const MODES: MemoryMode[] = ["meaning", "exact"];
const QUERY_MAX = 200;
/** A search for one kind asks wider: the kind is sorted out after the search. */
const QUERY_WIDE = 50;
/** gbrain's query answers with at most this many rows, whatever is asked. */
const QUERY_CAP = 100;
/** gbrain's query stops at a token budget (4000 by default, about 15 rows): it is raised with the rows asked for. */
const TOKENS_PER_ROW = 1500;
/** list_pages rows per call (the remote maximum). */
const LIST_FETCH = 100;
/** Extra list_pages rounds for one kind, which is sorted out of the newest pages of every kind. */
const EXTRA_ROUNDS = 5;
const TEXT_LIMIT = 120_000;
const FACT_LIMIT = 100;
const FACTS_IN_ALL = 5;
/** A fact shows its first line (cut at this length) as the title and the rest, around the query match, below. */
const FACT_TITLE = 80;
/** recall wants a start time: this reaches every fact. */
const SINCE_ALWAYS = "2000-01-01T00:00:00Z";

type Row = Record<string, unknown>;

export interface MemoryQuery {
  q: string;
  filter: MemoryFilter;
  /** Rows already shown (a listing or a search by meaning), or the resume point of an exact search. */
  offset: number;
  /** Rows one answer holds at most: one of MEMORY_LIMITS. */
  limit: number;
  mode: MemoryMode;
}

/** The query string of GET /memory as a query; a value outside its choices is a bad request. */
export function parseMemoryQuery(params: MemoryListParams): MemoryQuery {
  const filter = (params.filter || "all") as MemoryFilter;
  if (!FILTERS.includes(filter)) throw new DockError("bad_request", `filter is one of ${FILTERS.join(", ")}`);
  const mode = (params.mode || "meaning") as MemoryMode;
  if (!MODES.includes(mode)) throw new DockError("bad_request", `mode is one of ${MODES.join(", ")}`);
  const limit = params.limit ? Number(params.limit) : MEMORY_LIMITS[0];
  if (!(MEMORY_LIMITS as readonly number[]).includes(limit)) throw new DockError("bad_request", `limit is one of ${MEMORY_LIMITS.join(", ")}`);
  const q = (params.q ?? "").trim().slice(0, QUERY_MAX);
  return { q, filter, mode, limit, offset: Math.max(0, Math.floor(Number(params.offset) || 0)) };
}

const isRow = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const rowsOf = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);

function pageItem(row: Row, q: string, withSnippet: boolean, snippetText: unknown = row.chunk_text): MemoryItem | null {
  const slug = text(row.slug);
  if (!slug) return null;
  const sourceId = text(row.source_id) || WRITE_SOURCE;
  const kind = kindOf(slug, sourceId);
  const date = text(row.effective_date) || text(row.updated_at_iso) || text(row.updated_at);
  return {
    id: `${sourceId}:${slug}`,
    kind,
    slug,
    sourceId,
    factId: null,
    title: cleanTitle(row.title, slug),
    date: date || null,
    snippet: withSnippet ? snippetOf(snippetText, q) : "",
    hint: hintOf(kind, slug),
    text: null,
    deletable: sourceId === WRITE_SOURCE,
  };
}

/** Sources a listing looks in; empty when there is nothing to look in (no document folder for the documents chip). */
function listSources(filter: MemoryFilter, docSources: string[]): string[] {
  if (filter === "doc") return docSources;
  return filter === "all" ? [WRITE_SOURCE, ...docSources] : [WRITE_SOURCE];
}

/** A document source gbrain has not created yet (before the first index run) or has not shared with this connection reads as empty. */
function isSourceDenied(error: unknown): boolean {
  return /permission_denied|not federated|outside your granted|unknown_source/i.test(errorMessage(error));
}

/** Newest first: list_pages is asked in rounds of 100 and sorted by kind here until the asked rows are found. */
async function listPages(mcp: McpClient, docSources: string[], query: MemoryQuery): Promise<MemoryList> {
  let sources = listSources(query.filter, docSources);
  if (!sources.length) return { items: [], nextOffset: null };
  const prefix = query.filter === "worklog" ? { slug_prefix: "worklog/" } : query.filter === "session" ? { slug_prefix: "sessions/" } : {};
  const items: MemoryItem[] = [];
  const seen = new Set<string>();
  let next = query.offset;
  for (let round = 0; round < Math.ceil(query.limit / LIST_FETCH) + EXTRA_ROUNDS; round++) {
    let rows: Row[];
    try {
      rows = rowsOf(await mcp.callTool("list_pages", { source_ids: sources, sort: "updated_desc", limit: LIST_FETCH, offset: next, ...prefix }));
    } catch (e) {
      // Only the document sources are optional: the first round retries with the writable source alone.
      if (!isSourceDenied(e)) throw e;
      if (sources.every((id) => id !== WRITE_SOURCE)) return { items, nextOffset: null };
      sources = [WRITE_SOURCE];
      round--;
      continue;
    }
    for (const [index, row] of rows.entries()) {
      const item = pageItem(row, "", false);
      if (!item || (query.filter !== "all" && item.kind !== query.filter) || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
      if (items.length >= query.limit) {
        const consumed = next + index + 1;
        return { items, nextOffset: index + 1 === rows.length && rows.length < LIST_FETCH ? null : consumed };
      }
    }
    if (rows.length < LIST_FETCH) return { items, nextOffset: null };
    next += rows.length;
  }
  return { items, nextOffset: next };
}

/** Pages looked through for the save time of search hits; an older hit keeps the day gbrain gave. */
const SAVE_TIME_ROUNDS = 5;
/** A row count no brain reaches: through the CLI one list_pages call answers with every page. */
const EVERY_PAGE = 1_000_000;
/** A CLI search is answered by this time (ms): save times that are not there yet are left out. The screen gives up at 8 s. */
const ANSWER_TARGET_MS = 5000;

/** The save time of each wanted hit among list_pages rows. */
function saveTimes(rows: Row[], wanted: Set<string>): [string, string][] {
  return rows.map((row) => pageItem(row, "", false)).flatMap((item) => (item?.date && wanted.has(item.id) ? [[item.id, item.date] as [string, string]] : []));
}

/**
 * The CLI form of withSaveTimes. Rounds of 100 cost a process each and missed older pages, so one call reads them all.
 * A hit whose time is not there by the deadline shows no date rather than gbrain's day.
 */
async function withSaveTimesByCli(mcp: McpClient, items: MemoryItem[], deadline: number): Promise<MemoryItem[]> {
  if (!items.length) return items;
  const sourceIds = [...new Set(items.map((item) => item.sourceId))];
  const lookup = mcp.callTool("list_pages", { source_ids: sourceIds, sort: "updated_desc", limit: EVERY_PAGE }).then(rowsOf, (): Row[] => []);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Row[]>((resolve) => {
    timer = setTimeout(() => resolve([]), Math.max(0, deadline - performance.now()));
  });
  const rows = await Promise.race([lookup, late]);
  clearTimeout(timer);
  const times = new Map(saveTimes(rows, new Set(items.map((item) => item.id))));
  return items.map((item) => ({ ...item, date: times.get(item.id) ?? null }));
}

/**
 * Search results carry gbrain's effective_date, a day in UTC, or no date at all: east of UTC that showed a page one day
 * earlier than the recent list. A hit gets the save time the recent list shows.
 */
async function withSaveTimes(mcp: McpClient, items: MemoryItem[]): Promise<MemoryItem[]> {
  const wanted = new Set(items.map((item) => item.id));
  const times = new Map<string, string>();
  const sourceIds = [...new Set(items.map((item) => item.sourceId))];
  for (let round = 0; round < SAVE_TIME_ROUNDS && times.size < wanted.size; round++) {
    let rows: Row[];
    try {
      rows = rowsOf(await mcp.callTool("list_pages", { source_ids: sourceIds, sort: "updated_desc", limit: LIST_FETCH, offset: round * LIST_FETCH }));
    } catch {
      // The dates are a finishing touch: a list that cannot be read leaves them as the search gave them.
      break;
    }
    for (const [id, date] of saveTimes(rows, wanted)) times.set(id, date);
    if (rows.length < LIST_FETCH) break;
  }
  return items.map((item) => ({ ...item, date: times.get(item.id) ?? item.date }));
}

/** A team brain keeps sessions and worklogs in a project of its own, so the kind comes from the slug here; never deletable from this PC. */
function withTeamKind(item: MemoryItem): MemoryItem {
  const slug = item.slug ?? "";
  const kind = slug.startsWith("sessions/") ? "session" : slug.startsWith("worklog/") ? "worklog" : item.kind;
  return { ...item, kind, hint: hintOf(kind, slug), deletable: false };
}

/** A team brain's newest pages without a search: no source filter, so every project the key reads. Read only, paged by offset. */
export async function listTeamPages(mcp: McpClient, query: MemoryQuery): Promise<MemoryList> {
  const prefix = query.filter === "worklog" ? { slug_prefix: "worklog/" } : query.filter === "session" ? { slug_prefix: "sessions/" } : {};
  // One row more than asked tells whether another page follows
  const rows = rowsOf(await mcp.callTool("list_pages", { sort: "updated_desc", limit: query.limit + 1, offset: query.offset, ...prefix }));
  const items = rows.slice(0, query.limit).map((row) => pageItem(row, "", false)).filter((item): item is MemoryItem => item !== null).map((item) => withTeamKind(item));
  return { items, nextOffset: rows.length > query.limit ? query.offset + query.limit : null };
}

/** Search by meaning (gbrain's hybrid search): one call per round; the same page found by several of its parts shows once. */
async function searchPages(mcp: McpClient, docSources: string[], query: MemoryQuery): Promise<MemoryList> {
  const size = query.filter === "all" ? query.limit : Math.max(query.limit, QUERY_WIDE);
  if (query.filter === "doc" && !docSources.length) return { items: [], nextOffset: null };
  const scope = query.filter === "doc" ? { source_ids: docSources } : query.filter === "all" ? {} : { source_id: WRITE_SOURCE };
  const items: MemoryItem[] = [];
  const seen = new Set<string>();
  let next = query.offset;
  let hasMore = false;
  const matching = (row: Row): MemoryItem | null => {
    const memoryItem = pageItem(row, query.q, true);
    return memoryItem && (query.filter === "all" || memoryItem.kind === query.filter) && !seen.has(memoryItem.id) ? memoryItem : null;
  };
  for (let round = 0; round < 3 && !items.length; round++) {
    let rows: Row[];
    try {
      // One row more than shown tells whether another result exists
      rows = rowsOf(await mcp.callTool("query", { query: query.q, limit: size + 1, offset: next, token_budget: (size + 1) * TOKENS_PER_ROW, ...scope }));
    } catch (e) {
      // A document source that does not exist yet has nothing to find.
      if (query.filter === "doc" && isSourceDenied(e)) return { items, nextOffset: null };
      throw e;
    }
    if (!rows.length) return { items, nextOffset: null };
    const shown = Math.min(rows.length, size);
    next += shown;
    for (const row of rows.slice(0, shown)) {
      const memoryItem = matching(row);
      if (!memoryItem) continue;
      seen.add(memoryItem.id);
      items.push(memoryItem);
    }
    // A full answer of gbrain's cap may have been cut, so more may follow
    hasMore = rows.slice(shown).some(matching) || (size >= QUERY_CAP && rows.length >= QUERY_CAP);
    // Nothing of the wanted kind yet: the next rows are still looked through
    if (!items.length && rows.length > shown) hasMore = true;
  }
  return { items, nextOffset: hasMore ? next : null };
}

/** Where an exact search looks: one source (search_exact takes one) or every readable one, narrowed by slug prefix. */
function exactScope(filter: MemoryFilter, docSources: string[]): Record<string, string> {
  if (filter === "worklog") return { source_id: WRITE_SOURCE, slug_prefix: "worklog/" };
  if (filter === "session") return { source_id: WRITE_SOURCE, slug_prefix: "sessions/" };
  if (filter === "note") return { source_id: WRITE_SOURCE };
  if (filter === "doc" && docSources.length === 1) return { source_id: docSources[0] };
  return { source_id: "__all__" };
}

/**
 * Exact search (search_exact): every page holding the typed text as it is (case ignored), unranked, in page order.
 * The offset is search_exact's resume point; a scan cut by its limit or deadline continues from there.
 */
async function searchExact(mcp: McpClient, docSources: string[], query: MemoryQuery): Promise<MemoryList> {
  if (query.filter === "doc" && !docSources.length) return { items: [], nextOffset: null };
  let answer: unknown;
  try {
    answer = await mcp.callTool("search_exact", { phrase: query.q, limit: query.limit, ...(query.offset > 0 ? { after: query.offset } : {}), ...exactScope(query.filter, docSources) });
  } catch (e) {
    // A document source that does not exist yet has nothing to find.
    if (query.filter === "doc" && isSourceDenied(e)) return { items: [], nextOffset: null };
    throw e;
  }
  if (!isRow(answer)) return { items: [], nextOffset: null };
  const items: MemoryItem[] = [];
  for (const row of rowsOf(answer.matches)) {
    const first = rowsOf(row.snippets)[0];
    const item = pageItem(row, query.q, true, first?.text);
    if (item && (query.filter === "all" || item.kind === query.filter)) items.push(item);
  }
  const resume = Number(answer.resume_after);
  return { items, nextOffset: answer.complete === false && Number.isInteger(resume) && resume > 0 ? resume : null };
}

function factItem(row: Row, q: string): MemoryItem | null {
  const id = Number(row.fact_id ?? row.id);
  const body = unquote(text(row.fact)).trim();
  if (!Number.isInteger(id) || id <= 0 || !body || text(row.expired_at)) return null;
  const head = body.split("\n")[0];
  const sourceId = text(row.source_id) || WRITE_SOURCE;
  return {
    id: `fact:${id}`,
    kind: "fact",
    slug: null,
    sourceId,
    factId: id,
    title: head.length > FACT_TITLE ? `${head.slice(0, FACT_TITLE)}…` : head,
    date: text(row.created_at) || null,
    snippet: snippetOf(body.slice(Math.min(head.length, FACT_TITLE)), q),
    hint: text(row.entity_slug),
    text: body,
    deletable: sourceId === WRITE_SOURCE,
  };
}

/** The facts agents saved (remember), newest first, narrowed to the ones holding every query word (exact: the whole text). */
async function listFacts(mcp: McpClient, q: string, mode: MemoryMode): Promise<MemoryItem[]> {
  const answer = await mcp.callTool("recall", { since: SINCE_ALWAYS, include_undated: true, limit: FACT_LIMIT });
  const rows = isRow(answer) ? rowsOf(answer.facts) : [];
  const words = mode === "exact" ? [q.toLowerCase()].filter(Boolean) : queryWords(q);
  return rows
    .filter((row) => {
      const hay = `${unquote(text(row.fact))} ${text(row.entity_slug)} ${text(row.source)}`.toLowerCase();
      return words.every((word) => hay.includes(word));
    })
    .map((row) => factItem(row, q))
    .filter((item): item is MemoryItem => item !== null)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

/**
 * One answer of the memory list. `docSources` are the gbrain sources of the registered document folders. A search
 * (q) is by meaning (hybrid) or exact, an empty q lists the newest first; facts are in the facts chip and, a few, at the start of all.
 */
export async function listMemory(mcp: McpClient, docSources: string[], query: MemoryQuery, targetMs = ANSWER_TARGET_MS): Promise<MemoryList> {
  const deadline = performance.now() + targetMs;
  if (query.filter === "fact") return { items: (await listFacts(mcp, query.q, query.mode)).slice(0, query.limit), nextOffset: null };
  const pages = !query.q ? await listPages(mcp, docSources, query) : query.mode === "exact" ? await searchExact(mcp, docSources, query) : await searchPages(mcp, docSources, query);
  const isFirstOfAll = query.filter === "all" && query.offset === 0;
  // Pages are the main answer; an engine that cannot recall facts still lists them. Through the CLI each call costs a
  // process of its own, so there the facts are read while the save times are; over MCP one follows the other.
  const [dated, facts] = await Promise.all([
    !query.q ? pages.items : mcp.isCli ? withSaveTimesByCli(mcp, pages.items, deadline) : await withSaveTimes(mcp, pages.items),
    isFirstOfAll ? listFacts(mcp, query.q, query.mode).then((found) => found.slice(0, FACTS_IN_ALL), (): MemoryItem[] => []) : [],
  ]);
  if (!isFirstOfAll) return { items: dated, nextOffset: pages.nextOffset };
  const items = [...dated, ...facts];
  return { items: query.q ? items : items.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")), nextOffset: pages.nextOffset };
}

/** One page with its text (cut at the display limit); null when gbrain has no such page. */
export async function readMemoryPage(mcp: McpClient, slug: string, sourceId: string): Promise<MemoryPage | null> {
  const page = await mcp.callTool("get_page", { slug, source_id: sourceId }, { missingOk: true });
  if (!isRow(page)) return null;
  const item = pageItem({ ...page, slug, source_id: text(page.source_id) || sourceId, effective_date: "" }, "", false);
  if (!item) return null;
  const timeline = unquote(text(page.timeline)).trim();
  const full = `${unquote(text(page.compiled_truth))}${timeline ? `\n\n## ${m("memory.timeline")}\n${timeline}` : ""}`;
  return { item, text: full.slice(0, TEXT_LIMIT), truncated: full.length > TEXT_LIMIT };
}

/** Deletes one page or forgets one fact. Pages of a document folder are refused: the connection has no write grant there. */
export async function deleteMemory(mcp: McpClient, request: MemoryDeleteRequest): Promise<MemoryDeleteResult> {
  if (Number.isInteger(request.factId) && (request.factId as number) > 0) {
    await mcp.callTool("forget_fact", { id: request.factId, reason: `${DISPLAY_NAME} memory screen`, request_id: randomUUID() });
    return { deleted: "fact", id: `fact:${request.factId}` };
  }
  const slug = typeof request.slug === "string" ? request.slug.trim() : "";
  if (!slug) throw new DockError("bad_request", "slug or factId is required");
  const page = await mcp.callTool("get_page", { slug, source_id: request.sourceId || WRITE_SOURCE }, { missingOk: true });
  if (!isRow(page)) throw new DockError("not_found", m("memory.alreadyGone"));
  const sourceId = text(page.source_id) || WRITE_SOURCE;
  if (sourceId !== WRITE_SOURCE) throw new DockError("read_only", m("memory.readOnly"), m("memory.readOnlyHint"));
  await mcp.callTool("delete_page", { slug, source_id: sourceId, expected_revision: text(page.revision), request_id: randomUUID() });
  return { deleted: "page", id: `${sourceId}:${slug}` };
}
