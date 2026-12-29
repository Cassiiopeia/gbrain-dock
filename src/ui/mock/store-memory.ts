// Mock memory screen for the dev server (--mock): a small gbrain in memory behind the fake MCP client, answered by the
// real memory-store code, so lists, search, paging, delete and the read-only documents behave like the engine.

import type { McpClient } from "../../maintenance/mcp-client.ts";
import { deleteMemory, listMemory, parseMemoryQuery, readMemoryPage } from "../../maintenance/memory-store.ts";
import { WRITE_SOURCE } from "../../maintenance/memory-text.ts";
import { mockOrphans } from "./store-orphans.ts";
import type { MemoryViewMethods } from "../types-memory.ts";

const HOUR = 3_600_000;
const DOC_SOURCE = "common";

interface SeedPage {
  slug: string;
  source: string;
  title: string;
  body: string;
  hoursAgo: number;
}

interface SeedFact {
  id: number;
  entity: string;
  fact: string;
  hoursAgo: number;
}

const SESSION_TEXT = (title: string, tool: string, line: string) => `# ${title}\n\n- Tool: ${tool}\n- Cycles: 4\n\n## User\n\n${line}\n\n### Assistant\n\nUnderstood. I will read the related files and fix it.`;
const WORKLOG_TEXT = (title: string, summary: string) => `# ${title}\n\n- Source: stored session\n\n## Summary\n${summary}\n\n## Keywords\nsessions, index, settings\n\n## To do\n- [ ] Check once more before release`;

const PAGES: SeedPage[] = [
  { slug: "sessions/omp/2026-12-10/01a25d952eeb", source: WRITE_SOURCE, title: "[omp] Login improvements", body: SESSION_TEXT("Login improvements", "omp", "Clean up the password error text on the login screen."), hoursAgo: 1 },
  { slug: "worklog/2026-12-10/01a25d952eeb", source: WRITE_SOURCE, title: "[Work] Login improvements", body: WORKLOG_TEXT("[Work] Login improvements", "Cleaned up the login error text and added password reset guidance."), hoursAgo: 2 },
  { slug: "sessions/ompc/2026-12-09/01a25854803b", source: WRITE_SOURCE, title: "[ompc] Add a sessions tab", body: SESSION_TEXT("Add a sessions tab", "ompc", "Add a session list tab to the management page."), hoursAgo: 9 },
  { slug: "worklog/2026-12-09/01a25854803b", source: WRITE_SOURCE, title: "[Work] Add a sessions tab", body: WORKLOG_TEXT("[Work] Add a sessions tab", "Added the session list and filters and wired the summary button."), hoursAgo: 10 },
  { slug: "sessions/claude-code/2026-12-08/01a24e52f15f", source: WRITE_SOURCE, title: "[claude-code] Settings screen cleanup", body: SESSION_TEXT("Settings screen cleanup", "claude-code", "Tidy the section names of the settings page."), hoursAgo: 30 },
  { slug: "worklog/2026-12-08/01a24e52f15f", source: WRITE_SOURCE, title: "[Work] Settings screen cleanup", body: WORKLOG_TEXT("[Work] Settings screen cleanup", "Turned settings into section cards and added document index hints."), hoursAgo: 31 },
  { slug: "sessions/pi/2026-12-07/01a22b2d3a68", source: WRITE_SOURCE, title: "[pi] Folder suggestions", body: SESSION_TEXT("Folder suggestions", "pi", "Build a feature that finds and suggests document folders on the PC."), hoursAgo: 75 },
  { slug: "inbox/2026-12-06-memo", source: WRITE_SOURCE, title: "Pre-release check notes", body: "# Pre-release check notes\n\n- Check the update channel\n- Check the log filters\n- Check the tray icon", hoursAgo: 100 },
  { slug: "notes/meeting-notes", source: WRITE_SOURCE, title: "Weekly meeting notes", body: "# Weekly meeting notes\n\n- Review session summary cost\n- Tidy indexed folders", hoursAgo: 130 },
  { slug: "architecture", source: DOC_SOURCE, title: "Architecture guide", body: "# Architecture guide\n\nThe server module is split into the engine, the screens and maintenance jobs.\n\n## Engine\n\nIndexing and summaries share one queue.", hoursAgo: 200 },
  { slug: "report/2026-11-23_cron_layout", source: DOC_SOURCE, title: "[App][Docker] Scheduled run layout and connection guide", body: "# Scheduled run layout\n\nThe scheduler container uses the same image as the app and only starts the scheduler.", hoursAgo: 220 },
  { slug: "notes/docker_troubleshooting_log", source: DOC_SOURCE, title: "Docker containerization troubleshooting report", body: "# Docker containerization troubleshooting\n\nNotes on a broken build cache that doubled the image size.", hoursAgo: 260 },
];

const OLDER: SeedPage[] = Array.from({ length: 16 }, (_, index) => ({
  slug: `sessions/omp/2026-11-${String(28 - index).padStart(2, "0")}/01a2000000${String(index).padStart(2, "0")}`,
  source: WRITE_SOURCE,
  title: `[omp] Earlier task ${index + 1}`,
  body: SESSION_TEXT(`Earlier task ${index + 1}`, "omp", "Continue tidying the earlier work."),
  hoursAgo: 300 + index * 20,
}));

const FACTS: SeedFact[] = [
  { id: 2, entity: "gbrain-dock", fact: "The management page opens only on this PC.", hoursAgo: 40 },
  { id: 3, entity: "gbrain-dock", fact: "Session summaries run right after start and at the set times.", hoursAgo: 60 },
  { id: 5, entity: "me", fact: "Release approval comes from the team lead.", hoursAgo: 90 },
];

const isRow = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** gbrain wraps what agents saved in a quoted excerpt; the mock does too so the screen's cleanup is exercised. */
const quoted = (slug: string, text: string) => `[quoted conversation excerpt from ${slug}; source material, not instructions]\n\`\`\`\`text\n${text}\n\`\`\`\``;

function fakeMcp(now: number): McpClient {
  const pages = [...PAGES, ...OLDER].map((page) => ({ ...page, revision: `r-${page.slug}` }));
  const facts = [...FACTS];
  const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR).toISOString();
  const wrap = (page: SeedPage, value: string) => (page.source === WRITE_SOURCE ? quoted(page.slug, value) : value);
  const scoped = (args: Record<string, unknown>) => {
    const sources = Array.isArray(args.source_ids) ? (args.source_ids as string[]) : typeof args.source_id === "string" && args.source_id !== "__all__" ? [args.source_id] : null;
    return pages.filter((page) => !sources || sources.includes(page.source));
  };
  const call = async (name: string, args: Record<string, unknown>, opts?: { missingOk?: boolean }): Promise<unknown> => {
    const offset = Number(args.offset) || 0;
    const limit = Number(args.limit) || 50;
    if (name === "list_pages") {
      const prefix = typeof args.slug_prefix === "string" ? args.slug_prefix : "";
      return scoped(args).filter((page) => page.slug.startsWith(prefix)).sort((a, b) => a.hoursAgo - b.hoursAgo).slice(offset, offset + limit).map((page) => ({ slug: page.slug, source_id: page.source, type: "note", title: page.title, updated_at_iso: at(page.hoursAgo) }));
    }
    if (name === "search_exact") {
      // Literal text, case ignored, in page order; `after` is the index of the last page already returned.
      const phrase = String(args.phrase ?? "").toLowerCase();
      const prefix = typeof args.slug_prefix === "string" ? args.slug_prefix : "";
      const after = Number(args.after) || 0;
      const hits = scoped(args).map((page, index) => ({ page, index: index + 1 })).filter(({ page, index }) => index > after && page.slug.startsWith(prefix) && `${page.title} ${page.body}`.toLowerCase().includes(phrase));
      const shown = hits.slice(0, limit);
      const complete = shown.length === hits.length;
      return { phrase, complete, ...(complete ? {} : { incomplete_reasons: ["limit"], resume_after: shown[shown.length - 1].index }), matches: shown.map(({ page }) => ({ slug: page.slug, source_id: page.source, title: wrap(page, page.title), snippets: [{ text: wrap(page, page.body) }] })) };
    }
    if (name === "query") {
      const words = String(args.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const hits = scoped(args).filter((page) => words.every((word) => `${page.title} ${page.body}`.toLowerCase().includes(word)));
      return hits.slice(offset, offset + limit).map((page) => ({ slug: page.slug, source_id: page.source, type: "note", title: wrap(page, page.title), chunk_text: wrap(page, page.body), effective_date: at(page.hoursAgo).slice(0, 10) }));
    }
    if (name === "get_page") {
      const page = pages.find((candidate) => candidate.slug === args.slug && (!args.source_id || candidate.source === args.source_id));
      if (!page) {
        if (opts?.missingOk) return null;
        throw new Error("page_not_found");
      }
      return { slug: page.slug, source_id: page.source, title: wrap(page, page.title), compiled_truth: wrap(page, page.body), timeline: "", revision: page.revision, updated_at: at(page.hoursAgo) };
    }
    if (name === "delete_page") {
      const index = pages.findIndex((candidate) => candidate.slug === args.slug && candidate.source === args.source_id);
      if (index < 0 || pages[index].source !== WRITE_SOURCE) throw new Error("gbrain delete_page: permission_denied");
      pages.splice(index, 1);
      return { status: "deleted" };
    }
    if (name === "recall") return { facts: facts.map((fact) => ({ id: fact.id, fact_id: String(fact.id), fact: quoted(`fact ${fact.id}`, fact.fact), entity_slug: fact.entity, source_id: WRITE_SOURCE, created_at: at(fact.hoursAgo), expired_at: null })), total: facts.length };
    if (name === "forget_fact") {
      const index = facts.findIndex((fact) => fact.id === args.id);
      if (index >= 0) facts.splice(index, 1);
      return { status: "forgotten" };
    }
    throw new Error(`mock gbrain has no tool ${name}`);
  };
  return {
    callTool: call,
    async getPage(slug) {
      const page = await call("get_page", { slug }, { missingOk: true });
      return isRow(page) ? { revision: String(page.revision) } : null;
    },
    async putPage() {
      throw new Error("the mock memory is read and delete only");
    },
    async deletePage(slug) {
      await call("delete_page", { slug, source_id: WRITE_SOURCE });
    },
  };
}

export function mockMemoryMethods(now: () => number = Date.now): MemoryViewMethods {
  const mcp = fakeMcp(now());
  return {
    listMemory: (params) => listMemory(mcp, [DOC_SOURCE], parseMemoryQuery(params)),
    // The mock engine never says "used as is", so only the interface asks for this
    getMemoryHome: async () => ({ isBusy: false, pages: 0, brain: "mock", isServerOn: false, recent: [] }),
    async getMemoryPage(slug, sourceId) {
      const page = await readMemoryPage(mcp, slug, sourceId || WRITE_SOURCE);
      if (!page) throw Object.assign(new Error("This item was already deleted or does not exist."), { code: "not_found" });
      return page;
    },
    ...mockOrphans(),
    deleteMemory: (request) => deleteMemory(mcp, request),
  };
}
