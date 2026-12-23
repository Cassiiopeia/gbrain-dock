// Where PostgreSQL comes from: Dock sets one up on this computer, or a server the person has. Used by the
// database section of Settings and by the first setup.

import { esc, fmtBytes } from "../core.js";
import { t } from "../i18n.js";

const button = (id, text, isPrimary = false) => `<button id="${id}" class="btn btn-sm ${isPrimary ? "btn-primary" : ""}" type="button">${esc(text)}</button>`;
const line = (text) => `<div class="set-help">${esc(text)}</div>`;
const actions = (...items) => `<div class="set-row set-row-end">${items.join("")}</div>`;

function card(value, picked, title, note) {
  return `<label class="uninstall-card ${picked === value ? "is-selected" : ""}">
    <input type="radio" name="postgres-source" value="${value}" ${picked === value ? "checked" : ""}>
    <span class="uninstall-card-body"><span class="uninstall-card-title">${esc(title)}</span><span class="uninstall-card-note">${esc(note)}</span></span>
  </label>`;
}

/** Dock's own server: what it costs before the press, progress with a way out, then the move. */
function privateRows(server, readyRows) {
  const { run } = server;
  if (run.phase === "installing") {
    const percent = run.percent === null ? "" : ` ${run.percent}%`;
    return [
      `<div class="set-row"><div class="set-text"><div class="set-label">${esc(t(`database.private.step.${run.step ?? "download"}`) + percent)}</div>
        <progress class="db-progress" ${run.percent === null ? "" : `value="${run.percent}" max="100"`}></progress>${line(t("database.private.resumes"))}</div></div>`,
      actions(button("db-private-cancel", t("database.private.cancel"))),
    ];
  }
  if (run.phase === "ready" && run.plan) return readyRows(run.plan);
  const facts = server.isSetUp
    ? [line(t("database.private.already"))]
    : [line(t("database.private.download", { size: fmtBytes(server.downloadBytes) })), line(t("database.private.space", { size: fmtBytes(server.diskBytes) })), line(t("database.private.local"))];
  const failed = run.phase === "failed" ? `<div class="set-label">${esc(t("database.private.failed"))}</div>${line(run.error)}` : "";
  return [`<div class="set-row"><div class="set-text">${failed}${facts.join("")}</div></div>`, actions(button("db-private-setup", t(run.phase === "failed" ? "database.private.retry" : server.isSetUp ? "database.private.use" : "database.private.install"), true))];
}

/** Servers found running here; pressing one fills its port into the form. */
function foundRows(servers) {
  return servers.map((found) => {
    const name = t("database.private.found", { version: found.version ?? "", port: found.port });
    const note = found.hasVector === false ? t("database.private.needsVector", { command: `brew install pgvector` }) : t("database.private.askSignIn");
    return `<div class="set-row"><div class="set-text"><div class="set-label">${esc(name)}</div>${line(note)}</div><button class="btn btn-sm" type="button" data-found-port="${found.port}">${esc(t("database.private.fill"))}</button></div>`;
  });
}

/** The two cards and, under them, what the picked one needs. `existingRows` is the address form. */
export function postgresChoiceRows({ server, picked, existingRows, readyRows }) {
  const cards = [
    server.isOffered ? card("private", picked, t("database.private.title"), t("database.private.note")) : card("private", picked, t("database.private.title"), t("database.private.later")),
    card("existing", picked, t("database.existing.title"), t("database.existing.note")),
  ].join("");
  const rows = [`<div class="uninstall-cards db-sources" role="radiogroup">${cards}</div>`];
  if (picked === "private" && server.isOffered) rows.push(...privateRows(server, readyRows));
  if (picked === "existing") rows.push(...foundRows(server.servers), ...existingRows);
  return rows;
}
