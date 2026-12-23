// The storage row of the first setup: the built-in database, or a PostgreSQL GBrain-Dock sets up, and the wait for it.

import { esc, fmtBytes } from "../core.js";
import { t } from "../i18n.js";

function card(value, picked, title, note) {
  return `<label class="uninstall-card ${picked === value ? "is-selected" : ""}">
    <input type="radio" name="fs-storage" value="${value}" ${picked === value ? "checked" : ""}>
    <span class="uninstall-card-body"><span class="uninstall-card-title">${esc(title)}</span><span class="uninstall-card-note">${esc(note)}</span></span>
  </label>`;
}

export const storageSummary = (picked) => t(picked === "private" ? "firstSetup.storagePostgres" : "firstSetup.storageBuiltin");

export function storageBodyHtml(picked, server) {
  const facts = t("database.private.download", { size: fmtBytes(server.downloadBytes) }) + " · " + t("database.private.space", { size: fmtBytes(server.diskBytes) });
  return `<div class="uninstall-cards" role="radiogroup">
    ${card("builtin", picked, t("firstSetup.storageBuiltin"), t("firstSetup.storageBuiltinNote"))}
    ${card("private", picked, t("firstSetup.storagePostgres"), `${t("database.private.local")}. ${facts}`)}
  </div>`;
}

/** Waiting for the database: progress with a way out, or why it failed and how to go on without it. */
export function storageScreenHtml(run, stageHtml) {
  if (run.phase === "failed") {
    return stageHtml(`<div class="fs-center"><h2>${t("database.private.failed")}</h2><p class="fs-lead">${esc(t(`database.private.reason.${run.error}`) )}</p><div class="fs-actions"><button class="btn" type="button" data-fs="storage-builtin">${t("firstSetup.storageFallback")}</button><button class="btn btn-primary fs-big" type="button" data-fs="storage-retry">${t("database.private.retry")}</button></div></div>`);
  }
  const percent = run.percent === null || run.percent === undefined ? "" : ` ${run.percent}%`;
  return stageHtml(`<div class="fs-center"><h2>${esc(t(`database.private.step.${run.step ?? "download"}`) + percent)}</h2><p class="fs-lead">${t("database.private.resumes")}</p><progress class="db-progress" ${percent ? `value="${run.percent}" max="100"` : ""}></progress><div class="fs-actions"><button class="btn" type="button" data-fs="storage-builtin">${t("firstSetup.storageFallback")}</button></div></div>`);
}
