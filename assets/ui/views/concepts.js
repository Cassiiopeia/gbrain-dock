// Names, one-line descriptions, icons and colors (concept-* classes) of the three concepts, plus the session state badges.
// Every screen takes the names from here so the same word never means two things.

import { icon } from "../icons.js";
import { esc } from "../core.js";
import { t } from "../i18n.js";

export const CONCEPTS = {
  index: { key: "index", name: t("concept.index.name"), icon: "docIndex", about: t("concept.index.about") },
  store: { key: "store", name: t("concept.store.name"), icon: "sessionStore", about: t("concept.store.about") },
  summary: { key: "summary", name: t("concept.summary.name"), icon: "sessionSummary", about: t("concept.summary.about") },
};

/** Tag with the concept's icon and name in its color. */
export function conceptTagHtml(key) {
  const concept = CONCEPTS[key];
  return `<span class="concept-tag concept-${key}">${icon(concept.icon, { size: 13 })}${esc(concept.name)}</span>`;
}

/** Card head: icon, name, one-line description; `about` replaces the description. */
export function conceptHeadHtml(key, { title, about } = {}) {
  const concept = CONCEPTS[key];
  return `
    <div class="concept-head concept-${key}">
      <span class="comp-icon concept-icon" aria-hidden="true">${icon(concept.icon, { size: 18 })}</span>
      <div><div class="card-title">${esc(title ?? concept.name)}</div><div class="comp-about">${esc(about ?? concept.about)}</div></div>
    </div>`;
}

/** Badges of one session row: stored (always) plus pending or summarized; a session whose summary was given up shows the reason. */
export function sessionBadgesHtml(isSummarized, giveUp = null) {
  const stored = `<span class="pill badge-store" title="${esc(t("concept.storedTip"))}">${t("concept.stored")}</span>`;
  if (giveUp) return `${stored} <span class="pill pill-warn" title="${esc(giveUp.reason)}">${esc(t("concept.cannot", { reason: giveUp.reason }))}</span>`;
  return `${stored} ${isSummarized ? `<span class="pill badge-summary" title="${esc(t("concept.summarizedTip"))}">${t("concept.summarized")}</span>` : `<span class="pill pill-muted" title="${esc(t("concept.pendingTip"))}">${t("concept.pending")}</span>`}`;
}
