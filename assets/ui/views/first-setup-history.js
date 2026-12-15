// First setup, "past chats": the number found per tool for the row, and the console's backfill (setup variant, no heading) for choosing and running.

import { apiFetch } from "../core.js";
import { TOOL_NAMES } from "./first-setup-tools.js";
import { mountBackfill } from "./backfill.js";

/** Chats found per tool (profiles of one tool added up); empty when none exist. */
export async function loadHistoryCounts(signal) {
  const preview = await apiFetch("/api/backfill/preview", { signal });
  const countByTool = new Map();
  for (const profile of preview.profiles) countByTool.set(profile.tool, (countByTool.get(profile.tool) ?? 0) + profile.sessions);
  return [...countByTool].filter(([, count]) => count > 0).map(([tool, count]) => ({ name: TOOL_NAMES[tool] ?? tool, count }));
}

export function mountHistory(host, signal) {
  return mountBackfill(host, { signal, variant: "setup", isTitleShown: false });
}
