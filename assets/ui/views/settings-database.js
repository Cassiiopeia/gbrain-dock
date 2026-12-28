// Settings section: where the brain is kept, the move to PostgreSQL, recovery and the way back.

import { apiFetch, esc, fmtBytes, fmtTime, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { actions, button, note, rowHtml, sectionHtml } from "./set-rows.js";
import { fetchWriterOwner, writerOwnerRow } from "./writer-owner-notice.js";
import { isDatabaseDown, returnControls, returnRows } from "./settings-database-return.js";
import { postgresChoiceRows } from "./postgres-choice.js";
import { BACKUP_STARTED } from "./settings-backup.js";

const POLL_MS = 1000;
const CHECK_TIMEOUT_MS = 180000;
const STEPS = ["quiesce", "drain", "schema", "copy", "indexes", "verify", "cutover", "flip", "doctor"];
const BACK_STEPS = ["export", "rename", "create", "import", "compare", "embed"];
const BUSY = new Set(["moving", "movingBack", "recovering"]);
/** Same rule as isThisComputer in src/database/address.ts. */
const isLocalHost = (host) => host === "localhost" || host === "::1" || host === "[::1]" || host.startsWith("127.");
const TERMINAL_COMMAND = "gbrain-dock exec -- gbrain ...";
const REINDEX_COMMAND = "gbrain-dock exec -- gbrain embed --stale";

const post = (path, body = {}, options = {}) => apiFetch(path, { method: "POST", body: JSON.stringify(body), ...options });
const input = (icon, id, label, { type = "text", value = "", placeholder = "" } = {}) =>
  rowHtml({ icon, label, forId: id, control: `<input id="${id}" class="input mono wide" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">` });

/** The last server is filled in again: only the password has to be typed. */
function formRows(last) {
  const tls = ["off", "require", "verify-full"].map((mode) => `<option value="${mode}"${mode === last?.tls ? " selected" : ""}>${esc(t(`database.tls.${mode}`))}</option>`).join("");
  return [
    input(SETTING_ICONS.server, "db-host", t("database.host"), { value: last?.host ?? "localhost" }),
    input(SETTING_ICONS.port, "db-port", t("database.port"), { type: "number", value: String(last?.port ?? 5432) }),
    input(SETTING_ICONS.database, "db-name", t("database.name"), { value: last?.database ?? "", placeholder: "brain" }),
    input(SETTING_ICONS.user, "db-user", t("database.user"), { value: last?.user ?? "", placeholder: "brain" }),
    input(SETTING_ICONS.secretKey, "db-password", t("database.password"), { type: "password" }),
    rowHtml({ icon: SETTING_ICONS.secure, label: t("database.tlsLabel"), forId: "db-tls", control: `<select id="db-tls" class="input">${tls}</select>` }),
    `<div class="set-row" id="db-unencrypted" hidden><div class="set-text"><div class="set-help">${esc(t("database.notEncrypted"))}</div></div></div>`,
    actions(button("db-check", t("database.check"), true)),
  ];
}

function checkRows(checks, database) {
  return checks.map((check) => {
    const fix = check.sql ? `<div class="set-help">${esc(t("database.adminRuns", { database }))}</div><pre class="mono db-sql">${esc(check.sql)}</pre><button class="btn btn-sm db-copy" type="button">${esc(t("database.copy"))}</button>` : "";
    const chip = { text: t(check.isOk ? "database.passed" : "database.failed"), cls: check.isOk ? "pill-ok" : "pill-err" };
    return rowHtml({ icon: SETTING_ICONS.checks, label: t(`database.check_.${check.id}`), help: check.isOk ? (check.detail ?? "") : `${t(`database.fail.${check.id}`)} ${check.detail ?? ""}`, chip, extra: fix });
  });
}

/** Only offered when holding data is all that is wrong with the database. */
const isOnlyFilled = (checks) => checks.some((check) => !check.isOk) && checks.every((check) => check.isOk || check.id === "empty");

function newDatabaseRows() {
  return [note(`<div class="set-help">${esc(t("database.fresh.help"))}</div>`), actions(button("db-new", t("database.fresh.make"), true))];
}

/** Databases and folders the moves left behind, with where they are; Dock deletes none of them. */
function keptHtml({ databases, folders, isCurrentUnknown }) {
  if (isCurrentUnknown) return sectionHtml({ title: t("database.kept.title"), id: "set-sec-database-kept" }, [note(`<div class="set-help">${esc(t("database.kept.unknown"))}</div>`)]);
  if (!databases.length && !folders.length) return "";
  const row = (icon, name, parts) => rowHtml({ icon, label: name, help: parts.filter(Boolean).join(" · ") });
  const rows = [
    note(`<div class="set-help">${esc(t("database.kept.help"))}</div>`),
    ...databases.map((item) => row(SETTING_ICONS.database, item.name || t("database.kept.unreadable"), [t("database.kept.database"), item.usedAt ? fmtTime(item.usedAt) : "", item.bytes === null ? t("database.kept.sizeUnknown") : fmtBytes(item.bytes)])),
    ...folders.map((item) => row(SETTING_ICONS.folder, item.path, [t(item.isDamagedDatabase ? "database.kept.damaged" : "database.kept.folder"), fmtTime(item.date), fmtBytes(item.bytes), item.isGoBackCopy ? t("database.kept.goBackCopy") : ""])),
  ];
  return sectionHtml({ title: t("database.kept.title"), id: "set-sec-database-kept" }, rows);
}

function planRows(plan) {
  const summary = t("database.planSummary", { pages: plan.counts.pages, facts: plan.counts.facts, seconds: Math.max(1, plan.seconds) });
  const rows = [note(`<div class="set-label">${esc(summary)}</div><div class="set-help">${esc(t("database.planPause"))}</div><div class="set-help">${esc(t("database.planStays"))}</div>`)];
  // Offered, not required
  if (!plan.blockers.length) return [...rows, actions(button("db-backup", t("backup.first")), button("db-move", t("database.move"), true))];
  const linkable = plan.blockers.some((blocker) => blocker.includes("orphan_ratio"));
  // The one blocker Dock can clear gets a plain sentence; the others stay in gbrain's words
  const sentence = (blocker) => (blocker.includes("orphan_ratio") ? t("database.needsLinks") : blocker);
  rows.push(...plan.blockers.map((blocker) => note(`<div class="set-help">${esc(sentence(blocker))}</div>`)));
  if (linkable) rows.push(actions(button("db-link", t("database.linkPages"), true)));
  return rows;
}

function stepRows(step, steps = STEPS, prefix = "database") {
  const reached = steps.indexOf(step);
  const items = steps.map((name, index) => `<li class="${index < reached ? "is-done" : index === reached ? "is-active" : ""}">${esc(t(`${prefix}.step.${name}`))}</li>`).join("");
  return [note(`<div class="set-label">${esc(t(`${prefix}.moving`))}</div><ol class="db-steps">${items}</ol>`)];
}

function resultRow(result) {
  if (!result) return "";
  const line = (key) => `<div class="set-help">${esc(t(`database.result.${key}`, { before: result.before[key], after: result.after[key] }))}</div>`;
  const samples = t("database.result.samples", { matching: result.samplesMatching, total: result.samplesTotal });
  return note(`${line("pages")}${line("facts")}${line("links")}<div class="set-help">${esc(samples)}</div>`);
}

/** gbrain names what is lost table by table; that stays behind "details", the sentence is ours. */
function lossRows(loss) {
  const details = `<details class="set-more"><summary class="muted">${esc(t("database.lossDetails"))}</summary><div class="muted">${esc(loss.message)}</div></details>`;
  return [
    note(`<div class="set-label">${esc(t("database.lossTitle"))}</div><div class="set-help">${esc(t("database.lossBody"))}</div>${details}`),
    actions(button("db-keep", t("database.keep"), true), button("db-back-anyway", t("database.goBackAndDrop"))),
  ];
}

/** Moved, but Dock's token or the AI tools are still owed. */
function owedRows(owed) {
  return [
    note(`<div class="set-label">${esc(t("database.back.owedTitle"))}</div><div class="set-help">${esc(t("database.back.owedBody"))}</div><div class="muted">${esc(owed.reason)}</div>`),
    actions(button("db-connect", t("database.back.connect"), true)),
  ];
}

/** The way out when the database will not start: how old the newest backup is. undefined: not read yet. */
function newestBackupText(newest) {
  if (newest === undefined) return t("database.private.backupsReading");
  return newest ? t("database.private.restoreNewest", { time: fmtTime(newest.createdAt) }) : t("database.private.noBackup");
}

function bodyRows(view, ui) {
  const { run } = view;
  // Where the brain is cannot be read: neither "built-in" nor a way to move is offered
  if (view.isSettingsUnreadable) return [rowHtml({ icon: SETTING_ICONS.database, label: t("database.where"), help: t("database.settingsUnreadable"), chip: { text: t("database.unknown"), cls: "pill-err" } })];
  const where = rowHtml({ icon: SETTING_ICONS.database, label: t("database.where"), help: view.currentDatabase ? (view.isOwnServer ? t(view.ownServerProblem === null && !view.isOffByUser ? "database.private.current" : "database.private.currentStopped") : view.currentDatabase) : "", control: view.isSupported && view.engine === "pglite" && !ui.isFormOpen && !view.isInterrupted && !BUSY.has(run.phase) ? button("db-open", t("database.openForm")) : "", chip: { text: t(view.engine === "postgres" ? "database.postgres" : "database.builtIn") } });
  // Turned off by the person is not an error; a failed start says why, and a damaged one also leads to the backups. Both are offered everywhere, Windows too
  const ownRows = view.isOffByUser ? [note(`<div class="set-label">${esc(t("database.private.offByUser"))}</div><div class="set-help">${esc(t("database.private.offByUserBody"))}</div>`), actions(button("db-private-on", t("database.private.turnOn"), true))]
    : view.ownServerProblem !== null ? [note(`<div class="set-label">${esc(t("database.private.stopped"))}</div><div class="set-help">${esc(t(`database.private.reason.${view.ownServerProblem}`))}</div>`), ...(view.ownServerProblem === "damaged" ? [note(`<div class="set-help">${esc(newestBackupText(ui.newestBackup))}</div>`)] : []), actions(...(view.ownServerProblem === "damaged" && ui.newestBackup ? [button("db-to-backups", t("database.private.toBackups"))] : []), button("db-private-start", t("database.private.retry"), true))] : [];
  // Where moving is not offered: where the brain is, and why the built-in one stays where it is
  if (!view.isSupported) return view.engine === "pglite" ? [where, note(`<div class="set-help">${esc(t("database.notOnWindows"))}</div>`)] : [where, ...ownRows];
  if (BUSY.has(run.phase) && run.isWaitingServer) return [where, note(`<div class="set-help">${esc(t("backup.waitingServer"))}</div>`)];
  if (run.phase === "moving") return [where, ...stepRows(run.step)];
  if (run.phase === "movingBack") {
    const limited = run.step === "embed" ? [note(`<div class="set-help">${esc(t("database.back.embedding"))}</div>`)] : [];
    return [where, ...stepRows(run.step, BACK_STEPS, "database.back"), ...limited];
  }
  if (run.phase === "recovering") return [where, note(`<div class="set-help">${esc(t("database.working"))}</div>`)];
  const rows = [where];
  if (ui.writer) rows.push(writerOwnerRow(ui.writer));
  rows.push(...ownRows);
  if (view.owedConnection) rows.push(...owedRows(view.owedConnection));
  // gbrain's own words stay one press away: the sentence is in the person's language
  const said = run.refusal ? `<div class="set-help">${esc(t(`database.back.reason.${run.refusal.reason}`, run.refusal.values))}</div>` : `<div class="set-help">${esc(t("database.failedOther"))}</div><details class="set-more"><summary class="muted">${esc(t("update.resultDetails"))}</summary><div class="muted">${esc(run.error ?? "")}</div></details>`;
  if (run.phase === "failed") rows.push(note(`<div class="set-label">${esc(t("database.failedTitle"))}</div>${said}`));
  // Without a status the move buttons cannot be offered; everything already known stays, with a way to ask again
  if (view.statusError) rows.push(note(`<div class="set-label">${esc(t("database.statusFailed"))}</div><div class="set-help">${esc(view.statusError)}</div>`), actions(button("db-retry", t("database.retryStatus"))));
  if (run.loss) return [...rows, ...lossRows(run.loss)];
  if (view.isInterrupted) {
    const stopped = run.stopReason === "targetSchema" ? "database.interruptedTarget" : "database.interruptedRestart";
    const hint = run.canContinue === false ? stopped : "database.interrupted";
    const choices = run.canContinue === null ? [button("db-inspect", t("database.lookAgain"), true)]
      : [...(run.canContinue ? [button("db-continue", t("database.continue"), true)] : []), button("db-cancel", t("database.cancel"))];
    return [...rows, note(`<div class="set-help">${esc(t(hint))}</div>`), actions(...choices)];
  }
  if (view.engine === "postgres") {
    // The counts of the move are news once; afterwards the card says only where the brain is
    rows.push(ui.showResult ? resultRow(view.result) : "", note(`<details class="set-more"><summary class="muted">${esc(t("database.terminal"))}</summary><div class="set-help mono">${TERMINAL_COMMAND}</div></details>`));
    // A copy taken back from a brain another computer writes could never be written here
    // With the database stopped only the earlier copy can be taken back; without one there is nothing to offer
    if (!ui.writer && (!isDatabaseDown(view) || view.canGoBack)) rows.push(...returnRows(view, ui));
    return rows;
  }
  if (run.keptFolder) rows.push(note(`<div class="set-help">${esc(t("database.back.done"))} <span class="mono">${esc(run.keptFolder)}</span></div>`));
  if (run.isSearchLimited) rows.push(note(`<div class="set-help">${esc(t("database.back.limited"))} <span class="mono">${REINDEX_COMMAND}</span></div>`));
  if (ui.isFormOpen && ui.server) rows.push(...postgresChoiceRows({ server: ui.server, picked: ui.source, existingRows: formRows(view.lastAddress), readyRows: planRows }));
  return rows;
}

/** The whole section; redrawn on every state change. The typed address stays while it is only being checked. */
export function bindDatabaseSection(container) {
  const ui = { isFormOpen: false, inventory: null, kept: null, server: null, source: "private", isReturnOpen: false, isListReshown: false, isDbDown: false, way: "keep", pagesSince: undefined, showResult: false, writer: null };
  let view = null;
  let timer = null;

  const draw = () => {
    container.innerHTML = sectionHtml({ title: t("database.title"), id: "set-sec-database" }, bodyRows(view, ui)) + `<div id="db-answer"></div><div id="db-kept">${ui.kept ? keptHtml(ui.kept) : ""}</div>`;
    bind();
  };

  const refresh = async () => {
    clearTimeout(timer);
    if (!container.isConnected) return;
    const wasMoving = view?.run.phase === "moving";
    view = await apiFetch("/api/database");
    // The list changed after the yes: it is shown again, once per refusal
    const isUnconfirmed = view.run.phase === "failed" && view.run.refusal?.reason === "unconfirmed";
    if (isUnconfirmed && !ui.isListReshown) {
      ui.isListReshown = true;
      void returning.open().catch((error) => showToast(error.message, "err"));
      return;
    }
    if (!isUnconfirmed) ui.isListReshown = false;
    if (wasMoving && view.run.phase === "done") ui.showResult = true;
    // A setup started earlier is still running or waits for its move: show it again
    if (!ui.server && view.engine === "pglite" && !BUSY.has(view.run.phase)) {
      void apiFetch("/api/database/private", { timeoutMs: CHECK_TIMEOUT_MS }).then((server) => {
        if (server.run.phase === "idle") return;
        ui.server = server;
        ui.isFormOpen = true;
        ui.source = "private";
        void followSetup();
      }).catch(() => {}); // a server without these routes keeps the section as it is
    }
    draw();
    if (view.ownServerProblem === "damaged") void apiFetch("/api/backup").then((backups) => {
      ui.newestBackup = backups.backups[0] ?? null;
      draw();
    }).catch(() => {}); // the card keeps "reading"; the backup section below says what went wrong
    if (view.engine === "postgres" && !isDatabaseDown(view)) void fetchWriterOwner().then((writer) => {
      if (!writer || !container.isConnected) return;
      ui.writer = writer;
      draw();
    });
    // Apart from the section: asking a server for sizes can take a while and must not redraw the form
    if (!BUSY.has(view.run.phase)) void apiFetch("/api/database/kept", { timeoutMs: CHECK_TIMEOUT_MS }).then((kept) => {
      ui.kept = kept; // a later redraw (opening the form) keeps the list
      const box = container.querySelector("#db-kept");
      if (box) box.innerHTML = keptHtml(kept);
    }).catch((error) => showToast(error.message, "err"));
    if (BUSY.has(view.run.phase)) timer = setTimeout(() => void refresh(), POLL_MS);
  };

  const act = (selector, task) => {
    const target = container.querySelector(selector);
    target?.addEventListener("click", () => withBusy(target, async () => {
      try {
        await task();
      } catch (error) {
        showToast(error.message, "err");
      }
    }));
  };

  const showAnswer = (answer) => {
    const rows = [...checkRows(answer.checks, value("#db-name")), ...(isOnlyFilled(answer.checks) ? newDatabaseRows() : []), ...(answer.plan ? planRows(answer.plan) : [])];
    const box = container.querySelector("#db-answer");
    box.innerHTML = `<div class="card set-card">${rows.join("")}</div>`;
    for (const copy of box.querySelectorAll(".db-copy")) {
      copy.addEventListener("click", () => void navigator.clipboard.writeText(copy.previousElementSibling.textContent).then(() => showToast(t("database.copied"))));
    }
    act("#db-move", async () => {
      await post("/api/database/move", { planHash: answer.plan.planHash });
      ui.isFormOpen = false;
      await refresh();
    });
    act("#db-new", async () => {
      const made = await post("/api/database/new-database", typedRequest(), { timeoutMs: CHECK_TIMEOUT_MS });
      container.querySelector("#db-name").value = made.database;
      if (made.isCreated) return void container.querySelector("#db-check").click();
      box.innerHTML = `<div class="card set-card">${note(`<div class="set-help">${esc(t("database.fresh.denied"))}</div><pre class="mono db-sql">${esc(made.sql)}</pre>`)}</div>`;
    });
    act("#db-backup", backUpFirst);
    act("#db-link", async () => {
      await post("/api/database/link-pages", {}, { timeoutMs: CHECK_TIMEOUT_MS });
      container.querySelector("#db-check").click();
    });
  };

  const value = (id) => container.querySelector(id).value;
  const typedRequest = () => ({ address: { host: value("#db-host"), port: Number(value("#db-port")), database: value("#db-name"), user: value("#db-user"), tls: value("#db-tls") }, password: value("#db-password") });

  const refreshServer = async () => {
    ui.server = await apiFetch("/api/database/private", { timeoutMs: CHECK_TIMEOUT_MS });
  };

  const returning = returnControls({ container, ui, act, draw, post, refresh: () => refresh(), currentView: () => view, timeoutMs: CHECK_TIMEOUT_MS });

  const followSetup = async () => {
    clearTimeout(timer);
    if (!container.isConnected) return;
    await refreshServer();
    draw();
    if (ui.server.run.phase === "installing") timer = setTimeout(() => void followSetup(), POLL_MS);
  };

  const backUpFirst = async () => {
    await post("/api/backup/create");
    document.dispatchEvent(new CustomEvent(BACKUP_STARTED));
    showToast(t("backup.started"), "ok");
  };

  function bind() {
    act("#db-open", async () => {
      ui.isFormOpen = true;
      await refreshServer();
      // A setup already running, or a server already chosen before, keeps its card
      if (!ui.server.isOffered || view.lastAddress) ui.source = view.lastAddress && !ui.server.isSetUp ? "existing" : ui.source;
      if (!ui.server.isOffered) ui.source = "existing";
      draw();
    });
    for (const radio of container.querySelectorAll('input[name="postgres-source"]')) {
      radio.addEventListener("change", () => {
        ui.source = radio.value;
        draw();
      });
    }
    for (const found of container.querySelectorAll("[data-found-port]")) {
      found.addEventListener("click", () => {
        container.querySelector("#db-host").value = "127.0.0.1";
        container.querySelector("#db-port").value = found.dataset.foundPort;
      });
    }
    act("#db-private-setup", async () => {
      await post("/api/database/private/setup");
      await followSetup();
    });
    act("#db-private-cancel", async () => {
      await post("/api/database/private/cancel");
      await followSetup();
    });
    act("#db-private-on", async () => {
      await post("/api/database/private/start", {}, { timeoutMs: CHECK_TIMEOUT_MS });
      await refresh();
    });
    container.querySelector("#db-to-backups")?.addEventListener("click", () => document.getElementById("set-sec-backup")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    // The whole setup again: it downloads the program when that is what went missing
    act("#db-private-start", async () => {
      await post("/api/database/private/setup");
      for (;;) {
        await refreshServer();
        if (ui.server.run.phase !== "installing") break;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      if (ui.server.run.phase === "failed") showToast(t(`database.private.reason.${ui.server.run.error}`), "err");
      ui.server = null;
      await refresh();
    });
    // The move Dock's own server was set up for: the plan is already kept by the engine
    if (ui.server?.run.phase === "ready") {
      act("#db-move", async () => {
        await post("/api/database/move", { planHash: ui.server.run.plan.planHash });
        ui.isFormOpen = false;
        ui.server = null;
        await refresh();
      });
    }
    // Encryption follows the host until the person picks a mode themselves
    const host = container.querySelector("#db-host");
    const tls = container.querySelector("#db-tls");
    if (host && tls) {
      let isTlsPicked = false;
      const follow = () => {
        const typed = host.value.trim().toLowerCase();
        const isLocal = isLocalHost(typed);
        // The last choice belongs to the last server only: another host starts from its own default
        if (!isTlsPicked) tls.value = typed === view.lastAddress?.host.toLowerCase() ? view.lastAddress.tls : isLocal ? "off" : "require";
        container.querySelector("#db-unencrypted").hidden = isLocal || tls.value !== "off";
      };
      host.addEventListener("input", follow);
      tls.addEventListener("change", () => {
        isTlsPicked = true;
        follow();
      });
      follow();
    }
    act("#db-check", async () => {
      showAnswer(await post("/api/database/check", typedRequest(), { timeoutMs: CHECK_TIMEOUT_MS }));
    });
    act("#db-retry", refresh);
    act("#db-connect", async () => {
      await post("/api/database/connect", {}, { timeoutMs: CHECK_TIMEOUT_MS });
      await refresh();
    });
    returning.bind();
    act("#db-backup", backUpFirst);
    const startThen = (selector, path, body) => act(selector, async () => {
      await post(path, body?.() ?? {});
      await refresh();
    });
    startThen("#db-inspect", "/api/database/inspect");
    startThen("#db-continue", "/api/database/continue");
    startThen("#db-cancel", "/api/database/go-back");
    startThen("#db-back", "/api/database/go-back");
    act("#db-keep", async () => {
      await post("/api/database/keep");
      await refresh();
    });
    startThen("#db-back-anyway", "/api/database/go-back", () => ({ expect: view.run.loss.planHash }));
  }

  return refresh();
}
