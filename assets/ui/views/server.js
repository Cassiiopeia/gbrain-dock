// Server view (admin mode only): state and control of the shared gbrain server, its configuration and its log.

import { apiFetch, esc, renderCurrentView, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { skelCard, slot } from "../loader.js";
import { mountMembers } from "./server-members.js";
import { confirmAction, NO_DATA } from "./server-shared.js";
import { mountTeams } from "./server-teams.js";
import { mountTokens } from "./server-tokens.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

const LOG_LINES = 200;
/** Actions that cut other people off ask first. */
const CONFIRM_KEYS = { stop: "server.confirmStop", restart: "server.confirmRestart" };

/** The menu exists only on a PC with a management connection. */
export async function showServerMenu() {
  try {
    const { enabled } = await apiFetch("/api/admin");
    document.querySelector('.nav-item[data-view="server"]').classList.toggle("hidden", !enabled);
  } catch {
    // An engine without admin mode keeps the menu hidden.
  }
}

const valueHtml = (value) => `<span class="mono">${esc(value ?? NO_DATA)}</span>`;
const buttonHtml = (action, label, cls = "") => `<button class="btn btn-sm ${cls}" type="button" data-server-action="${action}">${label}</button>`;

function statusHtml(status) {
  const controls = status.running
    ? `${buttonHtml("restart", t("server.restart"))}${buttonHtml("stop", t("server.stop"), "btn-danger")}`
    : buttonHtml("start", t("server.start"), "btn-primary");
  const chip = !status.running
    ? { text: t("server.stopped"), cls: "pill-err" }
    : { text: t(status.healthy ? "server.running" : "server.unhealthy"), cls: status.healthy ? "pill-ok" : "pill-warn" };
  return sectionHtml({ title: t("server.status") }, [
    rowHtml({ label: t("server.state"), chip, help: status.running && status.healthy ? t("server.healthy") : "", control: `${controls}${buttonHtml("dashboard", t("server.dashboard"))}` }),
    rowHtml({ label: t("server.version"), control: valueHtml(status.version) }),
    rowHtml({ label: t("server.installed"), help: status.restartPending ? t("server.restartPending") : "", control: valueHtml(status.installedVersion) }),
    rowHtml({ label: t("server.service"), control: valueHtml(status.serviceName) }),
  ]);
}

function configHtml(config) {
  const { database } = config;
  const embedding = config.embeddingModel && `${config.embeddingModel}${config.embeddingDimensions ? ` · ${config.embeddingDimensions}` : ""}`;
  const rows = [
    ["server.engine", config.engine],
    ["server.database", database && `${database.host}${database.port ? `:${database.port}` : ""} / ${database.name}`],
    ["server.account", database?.user],
    ["server.embedding", embedding],
    ["server.internalUrl", config.internalUrl],
    ["server.adminToken", t(config.adminTokenReady ? "server.ready" : "server.missing")],
  ].map(([key, value]) => rowHtml({ label: t(key), control: valueHtml(value) }));
  return sectionHtml({ title: t("server.config"), about: config.unreadable ? t("server.unreadable") : "" }, rows);
}

function logsHtml({ lines }) {
  const body = lines.length ? `<pre class="server-log mono">${esc(lines.join("\n"))}</pre>` : `<p class="muted">${t("server.noLogs")}</p>`;
  return sectionHtml({ title: t("server.logs") }, [body]);
}

async function send(button, action) {
  await withBusy(button, async () => {
    try {
      if (action === "dashboard") {
        const { url } = await apiFetch("/api/admin/server/dashboard", { method: "POST", body: "{}" });
        window.open(url, "_blank", "noopener");
        return;
      }
      await apiFetch("/api/admin/server/control", { method: "POST", body: JSON.stringify({ action }) });
      showToast(t("server.done"));
      await renderCurrentView();
    } catch (error) {
      showToast(error.message, "err");
    }
  });
}

function onAction(button) {
  const action = button.dataset.serverAction;
  const confirmKey = CONFIRM_KEYS[action];
  if (!confirmKey) return void send(button, action);
  confirmAction({ title: t(`server.${action}`), text: t(confirmKey), label: t(`server.${action}`), run: () => send(button, action) });
}

export async function renderServer(root, ctx) {
  // A restored window may still point here after the management connection was removed.
  const { enabled } = await ctx.fetch("/api/admin");
  if (!ctx.alive) return;
  if (!enabled) {
    root.dataset.view = "";
    root.innerHTML = `<section class="card"><p>${t("server.noManagement")}</p><a class="btn" href="#dashboard">${t("nav.dashboard")}</a></section>`;
    return;
  }
  ctx.frame(`
    ${slot("server-status", skelCard(4))}
    ${slot("server-config", skelCard(5))}
    ${slot("server-tokens", skelCard(3))}
    ${slot("server-members", skelCard(3))}
    ${slot("server-teams", skelCard(3))}
    ${slot("server-logs", skelCard(5))}
  `);
  const card = (id, path, label, html, bind) =>
    ctx.card(root.querySelector(id), {
      key: `server:${path}`,
      label,
      load: (signal) => apiFetch(`/api/admin/${path}`, { signal }),
      render: (data, element) => {
        element.innerHTML = html(data);
        bind?.(element);
      },
    });
  // One read for every section that names a store.
  const teams = apiFetch("/api/admin/teams", { signal: ctx.signal }).then(
    (data) => data.teams,
    () => [],
  );
  await Promise.all([
    mountTokens(root.querySelector("#server-tokens"), ctx.signal, teams),
    mountMembers(root.querySelector("#server-members"), ctx.signal, teams),
    mountTeams(root.querySelector("#server-teams"), ctx.signal),
    card("#server-status", "server", t("server.status"), statusHtml, (element) => {
      for (const button of element.querySelectorAll("[data-server-action]")) button.addEventListener("click", () => onAction(button));
    }),
    card("#server-config", "config", t("server.config"), configHtml),
    card("#server-logs", `server/logs?lines=${LOG_LINES}`, t("server.logs"), logsHtml, (element) => {
      const log = element.querySelector(".server-log");
      if (log) log.scrollTop = log.scrollHeight;
    }),
  ]);
}
