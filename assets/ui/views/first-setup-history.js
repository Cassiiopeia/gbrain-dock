// First setup, "past chats": tool, number and a switch each, all off until the user turns one on (tools with no chats are left out);
// period and folders stay behind one "Details" line.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";
import { artSlotHtml } from "./first-setup-art.js";
import { TOOL_ICONS, TOOL_NAMES } from "./first-setup-tools.js";
import { mountBackfill } from "./backfill.js";

/** Chats found per tool (profiles of one tool added up); tools with no chats are left out. */
export async function loadHistory(signal) {
  const preview = await apiFetch("/api/backfill/preview", { signal });
  const byTool = new Map();
  for (const profile of preview.profiles) {
    const entry = byTool.get(profile.tool) ?? { id: profile.tool, name: TOOL_NAMES[profile.tool] ?? profile.tool, count: 0, profileIds: [], isOn: false };
    entry.count += profile.sessions;
    entry.profileIds.push(profile.id);
    byTool.set(profile.tool, entry);
  }
  return [...byTool.values()].filter((entry) => entry.count > 0);
}

const lineHtml = (entry, isDisabled) => `<label class="fs-tool">${artSlotHtml(`tool-${entry.id}`, TOOL_ICONS[entry.id] ?? "sessionSummary", { size: "large", className: "fs-art fs-tool-icon" })}<span class="fs-tool-text"><b>${esc(entry.name)}</b></span><span class="fs-count">${entry.count.toLocaleString()}</span><input class="fs-switch" type="checkbox" role="switch" data-fs-history-tool="${entry.id}" ${entry.isOn ? "checked" : ""} ${isDisabled ? "disabled" : ""}></label>`;

/** The body of the past-chats row; with session storage off the switches are locked and a line says why (an import would be refused). */
export const historyHtml = (items, { isSessionStorageOn }) => `${isSessionStorageOn === false ? `<p class="fs-lead">${esc(t("firstSetup.historyOff"))}</p>` : ""}${items.map((entry) => lineHtml(entry, isSessionStorageOn === false)).join("")}<button class="fs-more" type="button" data-fs="history-details">${t("firstSetup.details")}</button><div data-fs-history hidden></div>`;

/** The full backfill panel (period, folders), only when asked for. */
export function mountDetails(host, signal) {
  host.hidden = false;
  return mountBackfill(host, { signal, variant: "setup", isTitleShown: false });
}

/** Starts the import of the chats of the tools left on (runs in the background, as in the console). */
export async function startHistory(items) {
  const profileIds = items.filter((entry) => entry.isOn).flatMap((entry) => entry.profileIds);
  if (!profileIds.length) return;
  await apiFetch("/api/backfill/start", { method: "POST", body: JSON.stringify({ profileIds }) });
}
