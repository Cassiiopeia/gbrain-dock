// First setup, "a gbrain was found": the one copy plan (default), which AI tools move with it, the search line, and undo after the copy.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";

const MEGABYTE = 1024 * 1024;
export const formatSize = (bytes) => (bytes >= 1024 * MEGABYTE ? `${(bytes / (1024 * MEGABYTE)).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MEGABYTE))} MB`);

/** Asks the engine for one copy plan of the chosen brain; `blockedBy` is an answer for the screen, not an error. */
export async function loadPlan(source) {
  return apiFetch("/api/first-setup/plan", { method: "POST", body: JSON.stringify({ source }) });
}

const toolsNames = (tools) => [...new Set(tools.map((entry) => entry.tool))].join(", ");

/** The search line: only said when semantic search is not possible (the brain keeps its own embeddings, never re-embedded silently). */
function searchLineHtml(searchByMeaning) {
  if (searchByMeaning.isAvailable) return "";
  return `<p class="fs-note">${t(searchByMeaning.reason === "embeddings-off" ? "firstSetup.keywordOnlyOff" : "firstSetup.keywordOnlyOther")}</p>`;
}

function toolsHtml(plan, isRepointChosen) {
  const tools = plan.toolsOnOldBrain.repointable;
  const undetected = `<p class="fs-note">${t("firstSetup.toolsNotMoved")}</p>`;
  if (!tools.length) return undetected;
  return `<label class="fs-check"><input type="checkbox" data-fs="repoint" ${isRepointChosen ? "checked" : ""}><span><b>${t("firstSetup.toolsMove", { tools: esc(toolsNames(tools)) })}</b><small>${t("firstSetup.toolsUndo")}</small></span></label>${undetected}`;
}

/** The body of the brain row: size, the copy plan, a block with its reason, tools and the search line. */
export function existingHtml({ brain, plan, isRepointChosen, isSkipped }) {
  if (!plan) return `<p class="muted">${t("firstSetup.scanning")}</p>`;
  const blocked = plan.blockedBy ? `<p class="fs-note is-warn">${esc(plan.blockedBy.message)}</p><button class="btn btn-sm" type="button" data-fs="recheck">${t("firstSetup.checkAgain")}</button>` : "";
  const choice = (id, isOn, title, help) => `<button type="button" class="fs-choice ${isOn ? "is-on" : ""}" role="radio" aria-checked="${isOn}" data-fs="${id}"><span class="fs-choice-text"><b>${title}</b><small>${help}</small></span></button>`;
  const choices = choice("copy", !isSkipped, t("firstSetup.copyTitle"), t("firstSetup.copyHelp", { size: formatSize(brain.sizeBytes) })) + choice("empty", isSkipped, t("firstSetup.startEmpty"), t("firstSetup.emptyHelp"));
  return `${choices}${isSkipped ? "" : blocked + (plan.blockedBy ? "" : toolsHtml(plan, isRepointChosen) + searchLineHtml(plan.searchByMeaning))}`;
}
