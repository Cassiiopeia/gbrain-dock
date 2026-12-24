// Settings section: where the brain is kept, the move to PostgreSQL, recovery and the way back.

import { apiFetch, esc, fmtBytes, fmtTime, reportProblem, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml } from "./set-rows.js";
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
const button = (id, text, isPrimary = false, isDisabled = false) => `<button id="${id}" class="btn btn-sm ${isPrimary ? "btn-primary" : ""}" type="button"${isDisabled ? " disabled" : ""}>${esc(text)}</button>`;
const input = (icon, id, label, { type = "text", value = "", placeholder = "" } = {}) =>
  rowHtml({ icon, label, forId: id, control: `<input id="${id}" class="input mono wide" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">` });
const note = (html) => `<div class="set-row"><div class="set-text">${html}</div></div>`;
const actions = (...items) => `<div class="set-row set-row-end">${items.join("")}</div>`;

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
function keptHtml({ databases, folders }) {
  if (!databases.length && !folders.length) return "";
  const row = (icon, name, parts) => rowHtml({ icon, label: name, help: parts.filter(Boolean).join(" · ") });
  const rows = [
    note(`<div class="set-help">${esc(t("database.kept.help"))}</div>`),
    ...databases.map((item) => row(SETTING_ICONS.database, item.name || t("database.kept.unreadable"), [t("database.kept.database"), item.usedAt ? fmtTime(item.usedAt) : "", item.bytes === null ? t("database.kept.sizeUnknown") : fmtBytes(item.bytes)])),
    ...folders.map((item) => row(SETTING_ICONS.folder, item.path, [t("database.kept.folder"), fmtTime(item.date), fmtBytes(item.bytes), item.isGoBackCopy ? t("database.kept.goBackCopy") : ""])),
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

const lostText = (item) => t(`database.back.lost.${item.kind}`, { count: item.count });
const listed = (title, items) => items.length ? `<div class="set-label">${esc(t(title))}</div><ul class="set-help">${items.map((item) => `<li>${esc(lostText(item))}</li>`).join("")}</ul>` : "";

/** Records this version cannot move: the reason and a report, no Move button. */
function blockedRows(blocking) {
  return [
    note(`<div class="set-help">${esc(t("database.back.blockedTitle"))}</div><ul class="set-help">${blocking.map((item) => `<li>${esc(lostText(item))}</li>`).join("")}</ul><div class="set-help">${esc(t("database.back.cannot"))}</div><button id="db-report" class="btn btn-sm" type="button">${esc(t("database.back.report"))}</button>`),
    actions(button("db-move-back-cancel", t("database.keep")), button("db-recount", t("database.back.recount"), true)),
  ];
}

/** What export and import cannot bring along is counted and listed before anything can start. */
function moveBackRows(ui) {
  if (!ui.isMoveBackOpen) return [actions(button("db-move-back-open", t("database.back.open")))];
  const cancel = button("db-move-back-cancel", t("database.keep"));
  if (!ui.inventory) return [note(`<div class="set-help">${esc(t("database.back.counting"))}</div>`), actions(cancel)];
  const { leftBehind, confirmation, hasOutsideFolders } = ui.inventory;
  const blocking = leftBehind.filter((item) => item.isBlocking);
  if (blocking.length) return blockedRows(blocking);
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

function bodyRows(view, ui) {
  const { run } = view;
  const where = rowHtml({ icon: SETTING_ICONS.database, label: t("database.where"), help: view.currentDatabase ?? "", control: view.isSupported && view.engine === "pglite" && !ui.isFormOpen && !view.isInterrupted && !BUSY.has(run.phase) ? button("db-open", t("database.openForm")) : "", chip: { text: t(view.engine === "postgres" ? "database.postgres" : "database.builtIn") } });
  // Where moving is not offered, only where the brain is
  if (!view.isSupported) return [where];
  if (run.phase === "moving") return [where, ...stepRows(run.step)];
  if (run.phase === "movingBack") {
    const limited = run.step === "embed" ? [note(`<div class="set-help">${esc(t("database.back.embedding"))}</div>`)] : [];
    return [where, ...stepRows(run.step, BACK_STEPS, "database.back"), ...limited];
  }
  if (run.phase === "recovering") return [where, note(`<div class="set-help">${esc(t("database.working"))}</div>`)];
  const rows = [where];
  if (view.owedConnection) rows.push(...owedRows(view.owedConnection));
  if (run.phase === "failed") rows.push(note(`<div class="set-label">${esc(t("database.failedTitle"))}</div><div class="set-help">${esc(run.refusal ? t(`database.back.reason.${run.refusal.reason}`, run.refusal.values) : run.error)}</div>`));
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
    rows.push(resultRow(view.result), note(`<div class="set-help">${esc(t("database.terminal"))} <span class="mono">${TERMINAL_COMMAND}</span></div>`));
    if (view.canGoBack) rows.push(actions(button("db-back", t("database.goBack"))));
    rows.push(...moveBackRows(ui));
    return rows;
  }
  if (run.keptFolder) rows.push(note(`<div class="set-help">${esc(t("database.back.done"))} <span class="mono">${esc(run.keptFolder)}</span></div>`));
  if (run.isSearchLimited) rows.push(note(`<div class="set-help">${esc(t("database.back.limited"))} <span class="mono">${REINDEX_COMMAND}</span></div>`));
  if (ui.isFormOpen) rows.push(...formRows(view.lastAddress));
  return rows;
}

/** The whole section; redrawn on every state change. The typed address stays while it is only being checked. */
export function bindDatabaseSection(container) {
  const ui = { isFormOpen: false, isMoveBackOpen: false, isListReshown: false, inventory: null, kept: null };
  let view = null;
  let timer = null;

  const draw = () => {
    container.innerHTML = sectionHtml({ title: t("database.title"), id: "set-sec-database" }, bodyRows(view, ui)) + `<div id="db-answer"></div><div id="db-kept">${ui.kept ? keptHtml(ui.kept) : ""}</div>`;
    bind();
  };

  const refresh = async () => {
    clearTimeout(timer);
    if (!container.isConnected) return;
    view = await apiFetch("/api/database");
    // The list changed after the yes: it is shown again, once per refusal
    const isUnconfirmed = view.run.phase === "failed" && view.run.refusal?.reason === "unconfirmed";
    if (isUnconfirmed && !ui.isListReshown) {
      ui.isListReshown = true;
      void openMoveBack().catch((error) => showToast(error.message, "err"));
      return;
    }
    if (!isUnconfirmed) ui.isListReshown = false;
    draw();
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

  const loadInventory = async () => {
    ui.inventory = await apiFetch("/api/database/left-behind", { timeoutMs: CHECK_TIMEOUT_MS });
    draw();
  };

  const openMoveBack = async () => {
    ui.inventory = null;
    ui.isMoveBackOpen = true;
    draw();
    try {
      await loadInventory();
    } catch (error) {
      // Without the list there is nothing to agree to: close it again
      ui.isMoveBackOpen = false;
      draw();
      throw error;
    }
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

  const backUpFirst = async () => {
    await post("/api/backup/create");
    document.dispatchEvent(new CustomEvent(BACKUP_STARTED));
    showToast(t("backup.started"), "ok");
  };

  function bind() {
    act("#db-open", async () => {
      ui.isFormOpen = true;
      draw();
    });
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
    const showMoveBack = (isOpen) => async () => {
      ui.isMoveBackOpen = isOpen;
      draw();
    };
    act("#db-move-back-open", async () => {
      await openMoveBack();
    });
    act("#db-move-back-cancel", showMoveBack(false));
    act("#db-recount", loadInventory);
    const confirmBox = container.querySelector("#db-confirm");
    confirmBox?.addEventListener("change", () => (container.querySelector("#db-move-back").disabled = !confirmBox.checked));
    act("#db-report", async () => {
      const stuck = ui.inventory.leftBehind.filter((item) => item.isBlocking);
      // Table names go in the report only
      const body = stuck.map((item) => `- ${lostText(item)}${item.tables ? ` [${item.tables}]` : ""}`).join("\n");
      reportProblem({ title: t("database.back.reportTitle"), body });
    });
    act("#db-backup", backUpFirst);
    act("#db-move-back", async () => {
      ui.isMoveBackOpen = false;
      await post("/api/database/move-back", { confirmation: ui.inventory.confirmation });
      await refresh();
    });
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
