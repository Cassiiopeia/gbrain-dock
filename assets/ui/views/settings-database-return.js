// The way from PostgreSQL back to the built-in database: keep everything as it is now, or take the copy from before the move.

import { esc } from "../core.js";
import { t } from "../i18n.js";
import { actions, button, note } from "./set-rows.js";

/** One way in, two ways back: keep everything as it is now, or take the copy from before the move. */
export function returnRows(view, ui) {
  if (!ui.isReturnOpen) return [actions(button("db-return-open", t("database.return.open")))];
  const card = (value, title, noteText) => `<label class="uninstall-card ${ui.way === value ? "is-selected" : ""}"><input type="radio" name="db-way" value="${value}" ${ui.way === value ? "checked" : ""}>
    <span class="uninstall-card-body"><span class="uninstall-card-title">${esc(title)}</span><span class="uninstall-card-note">${esc(noteText)}</span></span></label>`;
  const missing = ui.pagesSince === null ? t("database.return.beforeCounting") : ui.pagesSince === 0 ? t("database.return.beforeNone") : t("database.return.beforeNote", { count: ui.pagesSince });
  const stay = button("db-return-cancel", t("database.return.stay"));
  if (ui.isDbDown && view.canGoBack) return [`<div class="uninstall-cards db-sources" role="radiogroup">${card("before", t("database.return.before"), t("database.return.beforeUnknown"))}</div>`, actions(stay, button("db-back", t("database.return.beforeStart"), true))];
  const cards = view.canGoBack ? [`<div class="uninstall-cards db-sources" role="radiogroup">${card("keep", t("database.return.keep"), t("database.return.keepNote"))}${card("before", t("database.return.before"), missing)}</div>`] : [];
  if (ui.way === "before" && view.canGoBack) return [...cards, actions(stay, button("db-back", t("database.return.beforeStart"), true))];
  return [...cards, ...moveBackRows(ui)];
}

/** What export and import cannot bring along is counted and listed before anything can start. */
function moveBackRows(ui) {
  const cancel = button("db-return-cancel", t("database.return.stay"));
  if (!ui.inventory) return [note(`<div class="set-help">${esc(t("database.back.counting"))}</div>`), actions(cancel)];
  const { leftBehind, hasOutsideFolders } = ui.inventory;
  const listed = (title, rows) => rows.length ? `<div class="set-label">${esc(t(title))}</div><ul class="set-help">${rows.map((item) => `<li>${esc(t(`database.back.lost.${item.kind}`, { count: item.count, tables: item.tables ?? "" }))}</li>`).join("")}</ul>` : "";
  const blocking = leftBehind.filter((item) => item.isBlocking);
  // While something cannot be carried there is no Move button, only the reason
  if (blocking.length) return [note(listed("database.back.blockedTitle", blocking)), actions(cancel)];
  const lost = listed("database.back.title", leftBehind);
  const lines = ["database.back.stays", ...(hasOutsideFolders ? ["database.back.folders"] : []), "database.back.reindex"];
  return [
    note(`${lost}${lines.map((key) => `<div class="set-help">${esc(t(key))}</div>`).join("")}`),
    actions(cancel, button("db-backup", t("backup.first")), button("db-move-back", t("database.back.start"), true)),
  ];
}

