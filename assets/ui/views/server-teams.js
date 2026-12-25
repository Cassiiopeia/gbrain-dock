// Team stores of the server view: one store per project; create, restart, read its log. A new account's address shows once.

import { artPictureHtml } from "../loader.js";
import { apiFetch, closeModal, esc, openModal, renderCurrentView, showToast } from "../core.js";
import { t } from "../i18n.js";
import { errorCard } from "../loader.js";
import { confirmAction, fieldValue, formModal, inputHtml, post, showSecret } from "./server-shared.js";

const LOG_LINES = 200;

function rowHtml(team) {
  const isUp = team.running && team.healthy;
  return `
    <tr>
      <th scope="row">${esc(team.project)}</th>
      <td><span class="pill ${isUp ? "pill-ok" : "pill-err"}">${t(!team.running ? "server.stopped" : team.healthy ? "server.running" : "server.unhealthy")}</span></td>
      <td class="mono">${esc(team.mcpUrl)}</td>
      <td><button class="btn btn-xs" type="button" data-log="${esc(team.project)}">${t("server.log")}</button> <button class="btn btn-xs" type="button" data-restart="${esc(team.project)}">${t("server.restart")}</button></td>
    </tr>`;
}

async function showLog(project) {
  try {
    const { lines } = await apiFetch(`/api/admin/teams/logs?${new URLSearchParams({ project, lines: LOG_LINES })}`);
    openModal({
      title: `${project} · ${t("server.log")}`,
      bodyHtml: lines.length ? `<pre class="server-log mono">${esc(lines.join("\n"))}</pre>` : `<p class="muted">${t("server.noLogs")}</p>`,
      footerButtons: [{ label: t("server.close"), onClick: closeModal }],
    });
  } catch (error) {
    showToast(error.message, "err");
  }
}

function askCreate() {
  formModal({
    title: t("server.newTeam"),
    bodyHtml: inputHtml("team-project", t("server.project"), { maxlength: 20, help: t("server.projectRule") }),
    submitLabel: t("server.create"),
    submit: async () => {
      const creation = await post("teams", { project: fieldValue("team-project") });
      closeModal();
      // Half way through, the account may exist already: its address is handed over with the reason.
      const note = creation.created ? t("server.writerOnce") : `${t("server.teamIncomplete")} ${creation.error ?? ""}`;
      await renderCurrentView();
      if (creation.writerConnectionUrl) showSecret({ title: t("server.writerTitle"), note, fields: [[t("server.address"), creation.writerConnectionUrl]], copyLabel: t("server.copyAddress") });
      else showToast(creation.created ? t("server.done") : note, creation.created ? "ok" : "err");
    },
  });
}

/** Draws the team store section into `element`. */
export async function mountTeams(element, signal) {
  if (!element) return;
  let teams;
  try {
    ({ teams } = await apiFetch("/api/admin/teams", { signal }));
  } catch (error) {
    if (error.name !== "AbortError" && element.isConnected) element.innerHTML = errorCard(error.message, { title: t("server.teams") });
    return;
  }
  if (!element.isConnected) return;
  const head = ["server.project", "server.state", "server.address"].map((key) => `<th scope="col">${t(key)}</th>`).join("");
  const body = teams.length ? `<div class="table-wrap"><table class="table"><thead><tr>${head}<th></th></tr></thead><tbody>${teams.map(rowHtml).join("")}</tbody></table></div>` : `<div class="art-empty muted">${artPictureHtml("no-team")}<span>${t("server.noTeams")}</span></div>`;
  element.innerHTML = `
    <section class="set-section">
      <h3 class="set-heading">${t("server.teams")}</h3>
      <div class="card"><div class="card-header"><span></span><button class="btn btn-sm btn-primary" type="button" data-new-team>${t("server.newTeam")}</button></div>${body}</div>
    </section>`;
  element.querySelector("[data-new-team]").addEventListener("click", askCreate);
  for (const node of element.querySelectorAll("[data-log]")) node.addEventListener("click", () => void showLog(node.dataset.log));
  for (const node of element.querySelectorAll("[data-restart]")) {
    const project = node.dataset.restart;
    node.addEventListener("click", () =>
      confirmAction({
        title: t("server.restart"),
        text: t("server.confirmRestart"),
        label: t("server.restart"),
        run: async () => {
          await post("teams/restart", { project });
          showToast(t("server.done"));
          await mountTeams(element, signal);
        },
      }),
    );
  }
}
