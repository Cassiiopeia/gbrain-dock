// First setup, "a gbrain was found": copy or start empty, why a copy is blocked, and the keyword-only line. Tools are on the tools row.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";

const MEGABYTE = 1024 * 1024;
export const formatSize = (bytes) => (bytes >= 1024 * MEGABYTE ? `${(bytes / (1024 * MEGABYTE)).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MEGABYTE))} MB`);

/** Asks the engine for one copy plan of the chosen brain; `blockedBy` is an answer for the screen, not an error. */
export async function loadPlan(source) {
  return apiFetch("/api/first-setup/plan", { method: "POST", body: JSON.stringify({ source }) });
}

/** One line, only when semantic search is not possible (the brain keeps its own embeddings, never re-embedded silently). */
const searchLineHtml = (searchByMeaning) => (searchByMeaning.isAvailable ? "" : `<p class="fs-line">${t(searchByMeaning.reason === "embeddings-off" ? "firstSetup.keywordOnlyOff" : "firstSetup.keywordOnlyOther")}</p>`);

const choiceHtml = (id, isOn, title, help) => `<button type="button" class="fs-choice ${isOn ? "is-on" : ""}" role="radio" aria-checked="${isOn}" data-fs="${id}"><span class="fs-choice-text"><b>${title}</b><small>${help}</small></span></button>`;

/** The body of the brain row. */
export function existingHtml({ plan, isSkipped }) {
  if (!plan) return `<p class="fs-line">${t("firstSetup.scanning")}</p>`;
  const choices = choiceHtml("copy", !isSkipped, t("firstSetup.copyTitle"), t("firstSetup.copyHelp")) + (plan.canStartEmpty === false
    ? `<p class="fs-line">${t("firstSetup.emptyUnavailable")}</p>`
    : choiceHtml("empty", isSkipped, t("firstSetup.startEmpty"), t("firstSetup.emptyHelp")));
  if (isSkipped) return choices;
  const blocked = plan.blockedBy ? `<p class="fs-line is-warn">${esc(plan.blockedBy.message)} <button class="btn btn-sm" type="button" data-fs="recheck">${t("firstSetup.checkAgain")}</button></p>` : "";
  return choices + blocked + (plan.blockedBy ? "" : searchLineHtml(plan.searchByMeaning));
}
