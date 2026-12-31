// Settings section: back the brain up and restore a backup. Restoring keeps the brain in use.

import { apiFetch, esc, fmtBytes, fmtTime, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

const POLL_MS = 1000;
const OWED_POLL_MS = 5000;
const BUSY = new Set(["backingUp", "restoring"]);
/** Another section (before a move) starts a backup: this one follows it. */
export const BACKUP_STARTED = "gbrain-dock-backup-started";

const button = (attributes, text, isPrimary = false) => `<button ${attributes} class="btn btn-sm ${isPrimary ? "btn-primary" : ""}" type="button">${esc(text)}</button>`;
const note = (html) => `<div class="set-row"><div class="set-text">${html}</div></div>`;
const help = (text) => `<div class="set-help">${esc(text)}</div>`;

function statusRows(run) {
  if (BUSY.has(run.phase) && run.isWaitingServer) return [note(help(t("backup.waitingServer")))];
  if (BUSY.has(run.phase)) return [note(help(t(run.phase === "restoring" ? "backup.restoring" : run.step === "check" ? "backup.checking" : "backup.copying")))];
  if (run.phase === "failed") {
    const reason = run.refusal ? help(t(`backup.reason.${run.refusal.reason}`, run.refusal.values)) : `${help(t("database.failedOther"))}<details class="set-more"><summary class="muted">${esc(t("update.resultDetails"))}</summary><div class="muted">${esc(run.error ?? "")}</div></details>`;
    return [note(`<div class="set-label">${esc(t(`backup.failed.${run.action}`))}</div>${reason}`)];
  }
  if (run.phase !== "done") return [];
  if (run.action === "backup") return [note(help(t("backup.made")))];
  const damaged = run.keptDamagedConfig ? `${help(t("backup.damagedConfigKept"))}<div class="set-help mono">${esc(run.keptDamagedConfig)}</div>` : "";
  return [note(`${help(t("backup.restored"))}${run.keptFolder ? `<div class="set-help mono">${esc(run.keptFolder)}</div>` : ""}${damaged}`)];
}

/** An earlier restore left a linked brain in two places: say which holds what. */
function splitRows(split) {
  if (!split) return [];
  return [note(`<div class="set-label">${esc(t("backup.split.title"))}</div>${help(t("backup.split.database"))}<div class="set-help mono">${esc(split.databaseFolder)}</div>${help(t("backup.split.pages"))}<div class="set-help mono">${esc(split.pagesFolder)}</div>${help(t("backup.split.keep"))}`)];
}

/** A backup of an earlier version moved a linked brain to an empty database: say what was done and where pages are. */
function strayRows(stray) {
  if (!stray) return [];
  const path = (value) => `<div class="set-help mono">${esc(value)}</div>`;
  const candidates = stray.candidates?.length ? `${help(t("backup.stray.candidates"))}${stray.candidates.map(path).join("")}` : "";
  const kept = stray.kept.map((entry) => `${help(entry.pages === null ? t("backup.stray.keptUnread") : t("backup.stray.kept", { count: entry.pages }))}${path(entry.folder)}`).join("");
  return [note(`<div class="set-label">${esc(t("backup.stray.title"))}</div>${help(t(stray.isRestored ? "backup.stray.restored" : "backup.stray.notRestored"))}${path(stray.database)}${candidates}${kept}`)];
}

/** A restore's last steps did not pass: why, the two ways on, and where the replaced folder is. */
function owedRestoreRows(owed, isBusy) {
  if (!owed) return [];
  const aside = owed.setAside ? `${help(t("backup.owed.setAside"))}<div class="set-help mono">${esc(owed.setAside)}</div>` : "";
  const update = owed.canUpdate ? button('data-update-gbrain=""', t("backup.owed.update")) : "";
  const actions = isBusy ? [] : [`<div class="set-row set-row-end">${update}${button('data-finish=""', t("backup.attachments.retry"), true)}</div>`];
  return [note(`<div class="set-label">${esc(t("backup.owed.title"))}</div>${help(owed.reason)}${aside}`), ...actions];
}

/** A restore left attachments outside the brain folder to copy: the brain works meanwhile. */
function attachmentRows(owed, isBusy) {
  if (!owed) return [];
  const folder = owed.folder ? `<div class="set-help mono">${esc(owed.folder)}</div>` : "";
  const reason = owed.reason ? help(owed.reason) : "";
  const retry = owed.folder && !isBusy ? `<div class="set-row set-row-end">${button('data-attachments=""', t("backup.attachments.retry"), true)}</div>` : "";
  return [note(`<div class="set-label">${esc(t("backup.attachments.title"))}</div>${help(t("backup.attachments.help"))}${folder}${reason}`), ...(retry ? [retry] : [])];
}

/** A user who may not create databases makes one by hand and names it here. */
function databaseRows(run, name) {
  return [
    note(`<div class="set-help">${esc(t("database.adminRuns", { database: run.refusal.values.database }))}</div><pre class="mono db-sql">${esc(run.refusal.values.sql)}</pre>`),
    rowHtml({ icon: SETTING_ICONS.database, label: t("database.name"), forId: "backup-database", control: `<input id="backup-database" class="input mono wide" value="${esc(run.refusal.values.database)}">` }),
    `<div class="set-row set-row-end">${button(`data-restore-into="${esc(name)}"`, t("backup.restore"), true)}</div>`,
  ];
}

/** What a restore of this backup does not bring back. */
function leftOut(backup) {
  return [
    backup.excludedStorage ? t("backup.excluded", { backend: backup.excludedStorage }) : "",
    backup.leftOutStorage ? t("backup.storageLeftOut", { folder: backup.leftOutStorage }) : "",
    backup.outsideFolders?.length ? t("backup.outsideFolders", { count: backup.outsideFolders.length, folders: backup.outsideFolders.join(", ") }) : "",
  ].filter(Boolean);
}

function backupRow(backup, isBusy, isAsked, isRecoveryWaiting) {
  const facts = [t(`database.${backup.engine === "postgres" ? "postgres" : "builtIn"}`), t("backup.pages", { count: backup.counts.pages }), fmtBytes(backup.bytes)];
  const notes = [backup.hasNoBrain ? t("backup.noContent") : "", ...leftOut(backup), backup.isUpgradedOnRestore ? t("backup.upgrades") : "", backup.madeBy === "update" ? t("backup.madeByUpdate") : ""].filter(Boolean);
  const row = rowHtml({ icon: SETTING_ICONS.backup, label: fmtTime(backup.createdAt), help: [facts.join(" · "), ...notes].join(" · "), control: isBusy || isAsked || backup.hasNoBrain ? "" : button(`data-ask="${esc(backup.name)}"`, t("backup.restore")) });
  if (!isAsked) return [row];
  return [row, note(`${help(t("backup.confirm"))}${leftOut(backup).map(help).join("")}${isRecoveryWaiting ? help(t("backup.confirmGivesUpRecovery")) : ""}`), `<div class="set-row set-row-end">${button("data-cancel", t("backup.cancel"))}${button(`data-restore="${esc(backup.name)}"`, t("backup.restoreNow"), true)}</div>`];
}

export function bindBackupSection(container) {
  const ui = { asked: null, last: null };
  let view = null;
  let timer = null;

  const draw = () => {
    const isBusy = BUSY.has(view.run.phase);
    const rows = [
      rowHtml({ icon: SETTING_ICONS.backup, label: t("backup.label"), help: t("backup.private"), control: isBusy || view.owedRestore ? "" : button('data-create=""', t("backup.now"), true) }),
      note(`${help(t("backup.copyElsewhere"))}<div class="set-help mono">${esc(view.folder)}</div>`),
      ...strayRows(view.strayDatabase),
      ...splitRows(view.splitBrain),
      ...owedRestoreRows(view.owedRestore, isBusy),
      ...attachmentRows(view.owedAttachments, isBusy),
      ...statusRows(view.run),
      ...(view.run.refusal?.reason === "needsDatabase" && ui.last ? databaseRows(view.run, ui.last) : []),
      ...view.backups.flatMap((backup) => backupRow(backup, isBusy, ui.asked === backup.name, view.isUpdateRecoveryWaiting)),
    ];
    container.innerHTML = sectionHtml({ title: t("backup.title"), id: "set-sec-backup" }, rows);
    bind();
  };

  const refresh = async () => {
    clearTimeout(timer);
    if (!container.isConnected) return;
    view = await apiFetch("/api/backup");
    draw();
    // An owed restore can finish from the gbrain update, which this section does not run
    if (BUSY.has(view.run.phase) || view.owedRestore) timer = setTimeout(() => void refresh(), BUSY.has(view.run.phase) ? POLL_MS : OWED_POLL_MS);
  };

  const act = (selector, task) => {
    for (const target of container.querySelectorAll(selector)) {
      target.addEventListener("click", () => withBusy(target, async () => {
        try {
          await task(target);
        } catch (error) {
          showToast(error.message, "err");
        }
      }));
    }
  };

  const start = async (path, body = {}) => {
    ui.asked = null;
    await apiFetch(path, { method: "POST", body: JSON.stringify(body) });
    await refresh();
  };

  function bind() {
    act("[data-create]", () => start("/api/backup/create"));
    act("[data-attachments]", () => start("/api/backup/attachments"));
    act("[data-finish]", () => start("/api/backup/finish"));
    act("[data-update-gbrain]", async () => {
      await apiFetch("/api/gbrain/update/apply", { method: "POST", body: JSON.stringify({}) });
      showToast(t("backup.owed.updateStarted"), "ok");
      await refresh();
    });
    act("[data-ask]", async (target) => {
      ui.asked = target.dataset.ask;
      draw();
    });
    act("[data-cancel]", async () => {
      ui.asked = null;
      draw();
    });
    act("[data-restore]", (target) => {
      ui.last = target.dataset.restore;
      // The confirmation above said what a waiting recovery loses
      return start("/api/backup/restore", { name: ui.last, isGivingUpUpdateRecovery: view.isUpdateRecoveryWaiting });
    });
    act("[data-restore-into]", (target) => start("/api/backup/restore", { name: target.dataset.restoreInto, database: container.querySelector("#backup-database").value, isGivingUpUpdateRecovery: view.isUpdateRecoveryWaiting }));
  }

  document.addEventListener(BACKUP_STARTED, () => void refresh());
  return refresh();
}
