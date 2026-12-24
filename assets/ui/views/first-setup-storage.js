// The storage row of the first setup: the built-in database, or a PostgreSQL GBrain-Dock sets up, and the wait for it.

import { esc, fmtBytes } from "../core.js";
import { t } from "../i18n.js";

function card(value, picked, title, note) {
  return `<label class="uninstall-card ${picked === value ? "is-selected" : ""}">
    <input type="radio" name="fs-storage" value="${value}" ${picked === value ? "checked" : ""}>
    <span class="uninstall-card-body"><span class="uninstall-card-title">${esc(title)}</span><span class="uninstall-card-note">${esc(note)}</span></span>
  </label>`;
}

const SUMMARY = { private: "firstSetup.storagePostgres", existing: "database.existing.title", builtin: "firstSetup.storageBuiltin" };
export const storageSummary = (picked) => t(SUMMARY[picked]);

const field = (name, label, value, type = "text") => `<label class="fs-db-field"><span>${esc(label)}</span><input class="input mono" data-fs-db="${name}" type="${type}" value="${esc(value)}" autocomplete="off"></label>`;

/** The server answered well: a change of the address brings the check button back. */
const isChecked = (answer) => !!answer && (answer.isReady || answer.existingPages !== null);

/** The address of the person's server, and what the check of it said. */
function existingHtml(form, answer) {
  const said = !answer ? "" : answer.isReady ? `<p class="set-help">${esc(t("firstSetup.serverReady"))}</p>`
    : answer.existingPages !== null ? `<p class="set-help">${esc(t("firstSetup.serverHasBrain", { count: answer.existingPages }))}</p>${answer.schemaChange === "none" ? "" : `<p class="set-help">${esc(t(`firstSetup.serverSchema.${answer.schemaChange}`))}</p>`}<p class="set-help">${esc(t("firstSetup.serverHasBrainWrites"))}</p><button class="btn btn-sm btn-primary" type="button" data-fs="db-use">${esc(t("firstSetup.useThisBrain"))}</button>`
    : answer.checks.map((check) => `<p class="guide-error">${esc(t(`database.check_.${check.id}`))}: ${esc(t(`database.fail.${check.id}`))}</p>${check.sql ? `<pre class="mono db-sql">${esc(check.sql)}</pre>` : ""}`).join("");
  return `<div class="fs-db-form">${field("host", t("database.host"), form.host)}${field("port", t("database.port"), form.port, "number")}${field("database", t("database.name"), form.database)}${field("user", t("database.user"), form.user)}${field("password", t("database.password"), form.password, "password")}</div>
    ${said}${isChecked(answer) ? "" : `<button class="btn btn-sm" type="button" data-fs="db-check">${esc(t("database.check"))}</button>`}`;
}

export function storageBodyHtml(picked, server, form, answer) {
  const facts = t("database.private.download", { size: fmtBytes(server.downloadBytes) }) + " · " + t("database.private.space", { size: fmtBytes(server.diskBytes) });
  return `<div class="uninstall-cards" role="radiogroup">
    ${card("builtin", picked, t("firstSetup.storageBuiltin"), t(server.canMoveLater ? "firstSetup.storageBuiltinNote" : "firstSetup.storageBuiltinNoteFixed"))}
    ${server.isOffered ? card("private", picked, t("firstSetup.storagePostgres"), `${t("database.private.local")}. ${facts}`) : ""}
    ${card("existing", picked, t("database.existing.title"), t("database.existing.note"))}
  </div>${picked === "existing" ? existingHtml(form, answer) : ""}`;
}

/** Waiting for the database: progress with a way out, or why it failed and how to go on without it. */
export function storageScreenHtml(run, stageHtml) {
  if (run.phase === "failed") {
    return stageHtml(`<div class="fs-center"><h2>${t("database.private.failed")}</h2><p class="fs-lead">${esc(t(`database.private.reason.${run.error}`) )}</p><div class="fs-actions"><button class="btn" type="button" data-fs="storage-builtin">${t("firstSetup.storageFallback")}</button><button class="btn btn-primary fs-big" type="button" data-fs="storage-retry">${t("database.private.retry")}</button></div></div>`);
  }
  const percent = run.percent === null || run.percent === undefined ? "" : ` ${run.percent}%`;
  return stageHtml(`<div class="fs-center"><h2>${esc(t(`database.private.step.${run.step ?? "download"}`) + percent)}</h2><p class="fs-lead">${t("database.private.resumes")}</p><progress class="db-progress" ${percent ? `value="${run.percent}" max="100"` : ""}></progress><div class="fs-actions"><button class="btn" type="button" data-fs="storage-builtin">${t("firstSetup.storageFallback")}</button></div></div>`);
}
