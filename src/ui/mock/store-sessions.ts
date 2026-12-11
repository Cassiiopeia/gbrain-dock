// Mock sessions overview for the dev server (--mock): a fixed list over four tools, filtered like the engine does.

import type { SessionCounts, SessionListItem, SessionsOverview, SessionToolCounts } from "../../core/sessions-overview.ts";

const HOUR = 3_600_000;

/** tool, title, cwd, hours ago, cycles, summary model (null: pending), reason summarizing gave up (optional) */
const SEEDS: [string, string, string | null, number, number, string | null, string?][] = [
  ["omp", "Login improvements", "D:\\work\\app", 1, 6, "gpt-5-mini"],
  ["omp", "Deploy failure check", "D:\\work\\ops", 5, 3, null],
  ["ompc", "Add a sessions tab", "D:\\work\\gbrain-dock", 9, 12, null],
  ["ompc", "Fix summary progress", "D:\\work\\gbrain-dock", 20, 8, null],
  ["claude-code", "Settings screen cleanup", "D:\\work\\app", 30, 4, "gpt-5-mini"],
  ["claude-code", "More tests", "D:\\work\\lib", 52, 2, "gpt-5-mini"],
  ["pi", "Folder suggestions", null, 75, 5, "claude-haiku-5-5"],
  ["pi", "Log page filters", "D:\\work\\gbrain-dock", 100, 7, null],
  ["omp", "Release notes cleanup", "D:\\work\\docs", 130, 1, "gpt-5-mini"],
  ["codex", "Script cleanup", "D:\\work\\scripts", 200, 3, null, "The AI connection keeps being rejected. Check the API key in Settings."],
  ["omp", "DB migration", "D:\\work\\app", 260, 9, "gpt-5-mini"],
  ["ompc", "Tray icon", "D:\\work\\gbrain-dock", 300, 4, "gpt-5-mini"],
];

function items(now: number): SessionListItem[] {
  return SEEDS.map(([tool, title, cwd, hoursAgo, cycles, model, giveUp], index) => {
    const at = new Date(now - hoursAgo * HOUR);
    return {
      sessionId: `mock-${index}`,
      tool,
      title,
      cwd,
      date: at.toISOString().slice(0, 10),
      capturedAt: at.toISOString(),
      cycles,
      isSummarized: model !== null,
      model,
      worklog: model ? { date: at.toISOString().slice(0, 10), id: `m${index}` } : null,
      giveUp: giveUp ? { reason: giveUp } : null,
    };
  });
}

function count(list: SessionListItem[]): SessionCounts {
  const summarized = list.filter((item) => item.isSummarized).length;
  return { sessions: list.length, summarized, pending: list.length - summarized, newestAt: list.reduce<string | null>((newest, item) => (newest === null || item.capturedAt > newest ? item.capturedAt : newest), null) };
}

export function mockSessions(params: Record<string, string>, now = Date.now()): SessionsOverview {
  const all = items(now);
  const tools = [...new Set(all.map((item) => item.tool))].map((tool): SessionToolCounts => ({ tool, ...count(all.filter((item) => item.tool === tool)) })).sort((a, b) => b.sessions - a.sessions || a.tool.localeCompare(b.tool));
  const words = (params.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter((item) => {
    if (params.tool && item.tool !== params.tool) return false;
    if (params.state === "summarized" && !item.isSummarized) return false;
    if (params.state === "pending" && item.isSummarized) return false;
    if (params.from && item.date < params.from) return false;
    if (params.to && item.date > params.to) return false;
    const text = `${item.title} ${item.cwd ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const limit = Math.min(200, Math.max(1, Number(params.limit) || 30));
  const offset = Math.max(0, Number(params.offset) || 0);
  return { totals: count(all), tools, items: hits.slice(offset, offset + limit), matched: hits.length, offset, limit };
}
