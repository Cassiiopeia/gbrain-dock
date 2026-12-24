// The way from PostgreSQL back to the built-in database: keep everything as it is now, or take the copy from before the move.

import { apiFetch, esc, reportProblem } from "../core.js";
import { t } from "../i18n.js";
import { actions, button, note } from "./set-rows.js";

/** A stopped database answers no question: only the earlier copy is left. */
export const isDatabaseDown = (view) => view.ownServerProblem !== null || view.isOffByUser;

/** One way in, two ways back: keep everything as it is now, or take the copy from before the move. */
export function returnRows(view, ui) {
  if (!ui.isReturnOpen) return [actions(button("db-return-open", t("database.return.open")))];
  const card = (value, title, noteText) => `<label class="uninstall-card ${ui.way === value ? "is-selected" : ""}"><input type="radio" name="db-way" value="${value}" ${ui.way === value ? "checked" : ""}>
    <span class="uninstall-card-body"><span class="uninstall-card-title">${esc(title)}</span><span class="uninstall-card-note">${esc(noteText)}</span></span></label>`;
  const missing = missingPagesText(ui.pagesSince);
  const stay = button("db-return-cancel", t("database.return.stay"));
  if (ui.isDbDown && view.canGoBack) return [`<div class="uninstall-cards db-sources" role="radiogroup">${card("before", t("database.return.before"), t("database.return.beforeUnknown"))}</div>`, actions(stay, button("db-back", t("database.return.beforeStart"), true))];
  const cards = view.canGoBack ? [`<div class="uninstall-cards db-sources" role="radiogroup">${card("keep", t("database.return.keep"), t("database.return.keepNote"))}${card("before", t("database.return.before"), missing)}</div>`] : [];
  if (ui.way === "before" && view.canGoBack) {
    // Without a count, a copy of what is there now is offered beside the way back
    const backupFirst = ui.pagesSince === null ? [button("db-backup", t("backup.first"))] : [];
    return [...cards, actions(stay, ...backupFirst, button("db-back", t("database.return.beforeStart"), true))];
  }
  return [...cards, ...moveBackRows(ui)];
}

/** Pages the copy lacks: undefined while counting, null when they could not be counted. */
function missingPagesText(pagesSince) {
  if (pagesSince === undefined) return t("database.return.beforeCounting");
  if (pagesSince === null) return t("database.return.beforeUncounted");
  return pagesSince === 0 ? t("database.return.beforeNone") : t("database.return.beforeNote", { count: pagesSince });
}

const lostText = (item) => t(`database.back.lost.${item.kind}`, { count: item.count });
const listed = (title, items) => items.length ? `<div class="set-label">${esc(t(title))}</div><ul class="set-help">${items.map((item) => `<li>${esc(lostText(item))}</li>`).join("")}</ul>` : "";

/** Records this version cannot move: the reason and a report, no Move button. */
function blockedRows(blocking, cancel) {
  return [
    note(`${listed("database.back.blockedTitle", blocking)}<div class="set-help">${esc(t("database.back.cannot"))}</div><button id="db-report" class="btn btn-sm" type="button">${esc(t("database.back.report"))}</button>`),
    actions(cancel, button("db-recount", t("database.back.recount"), true)),
  ];
}

/** What export and import cannot bring along is counted and listed before anything can start. */
function moveBackRows(ui) {
  const cancel = button("db-return-cancel", t("database.return.stay"));
  if (!ui.inventory) return [note(`<div class="set-help">${esc(t("database.back.counting"))}</div>`), actions(cancel)];
  const { leftBehind, confirmation, hasOutsideFolders } = ui.inventory;
  const blocking = leftBehind.filter((item) => item.isBlocking);
  if (blocking.length) return blockedRows(blocking, cancel);
  const lost = listed("database.back.title", leftBehind.filter((item) => !item.needsConfirmation));
  // What the person made stays behind only with their yes: Move waits for the box
  const made = listed("database.back.madeTitle", leftBehind.filter((item) => item.needsConfirmation));
  const confirm = confirmation ? `<label class="set-help db-confirm"><input id="db-confirm" type="checkbox"> ${esc(t("database.back.confirm"))}</label>` : "";
  const lines = ["database.back.stays", ...(hasOutsideFolders ? ["database.back.folders"] : []), "database.back.reindex"];
  return [
    note(`${made}${confirm}${lost}${lines.map((key) => `<div class="set-help">${esc(t(key))}</div>`).join("")}`),
    actions(cancel, button("db-backup", t("backup.first")), button("db-move-back", t("database.back.start"), true, Boolean(confirmation))),
  ];
}

/** The presses of this flow. Opening reads what would stay behind and how many pages the old copy lacks; both only read. */
export function returnControls({ container, ui, act, draw, post, refresh, currentView, timeoutMs }) {
  const loadInventory = async () => {
    ui.inventory = await apiFetch("/api/database/left-behind", { timeoutMs });
    draw();
  };

  const open = async () => {
    const view = currentView();
    const isDown = isDatabaseDown(view);
    Object.assign(ui, { isReturnOpen: true, isDbDown: isDown, way: isDown ? "before" : "keep", inventory: null, pagesSince: undefined, showResult: false });
    draw();
    if (isDown) return;
    try {
      await loadInventory();
    } catch (error) {
      // Without the list there is nothing to agree to: close it again, unless the earlier copy can still be taken
      if (view.canGoBack) Object.assign(ui, { isDbDown: true, way: "before" });
      else ui.isReturnOpen = false;
      draw();
      throw error;
    }
    if (!view.canGoBack) return;
    ui.pagesSince = await apiFetch("/api/database/pages-since-move", { timeoutMs }).then((answer) => answer.pages).catch(() => null);
    draw();
  };

  const bind = () => {
    act("#db-return-open", open);
    act("#db-return-cancel", async () => {
      ui.isReturnOpen = false;
      draw();
    });
    for (const radio of container.querySelectorAll('input[name="db-way"]')) {
      radio.addEventListener("change", () => {
        ui.way = radio.value;
        draw();
      });
    }
    act("#db-recount", loadInventory);
    const confirmBox = container.querySelector("#db-confirm");
    confirmBox?.addEventListener("change", () => (container.querySelector("#db-move-back").disabled = !confirmBox.checked));
    act("#db-report", async () => {
      const stuck = ui.inventory.leftBehind.filter((item) => item.isBlocking);
      // Table names go in the report only
      const body = stuck.map((item) => `- ${lostText(item)}${item.tables ? ` [${item.tables}]` : ""}`).join("\n");
      reportProblem({ title: t("database.back.reportTitle"), body });
    });
    act("#db-move-back", async () => {
      ui.isReturnOpen = false;
      await post("/api/database/move-back", { confirmation: ui.inventory.confirmation });
      await refresh();
    });
  };

  return { open, bind };
}
