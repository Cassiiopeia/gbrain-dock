// First-run sessions step: lists the connected AI tools and explains in three lines how sessions are saved.
// "Done" goes to the sessions screen, "Skip" goes to the dashboard. The sessions screen can be opened again at any time.

import { apiFetch, esc, navigateTo } from "../core.js";
import { t } from "../i18n.js";
import { rowHtml, sectionHtml } from "./set-rows.js";
import { mountBackfill } from "./backfill.js";

const NOTES = [t("firstRunSessions.noteSaved"), t("firstRunSessions.noteSummarized"), t("firstRunSessions.noteMasked")];

function toolRows(items) {
  const connected = items.filter((item) => item.enabled);
  if (!connected.length) {
    return [rowHtml({ label: t("firstRunSessions.noToolsLabel"), help: t("firstRunSessions.noToolsHelp"), control: `<button class="btn btn-sm" type="button" data-act="connect">${t("firstRunSessions.connectTool")}</button>` })];
  }
  return connected.map((item) => rowHtml({ label: item.target.label, chip: { text: t("firstRunSessions.connected"), cls: "pill-ok" } }));
}

/** Builds a fresh container per step: when the step changes, the previous container's events end with it. */
export function mountSessionsStep(outer, { finish }) {
  const host = document.createElement("div");
  outer.replaceChildren(host);
  const notes = NOTES.map((line) => `<li>${esc(line)}</li>`).join("");
  host.innerHTML = `
    ${sectionHtml({ title: t("firstRunSessions.toolsTitle"), about: t("firstRunSessions.toolsAbout") }, [`<div id="fr-tools"><div class="set-row"><div class="set-text"><div class="set-help">${t("firstRunSessions.loading")}</div></div></div></div>`])}
    <section class="set-section">
      <h3 class="set-heading">${t("firstRunSessions.notesTitle")}</h3>
      <div class="card"><ul class="first-run-notes">${notes}</ul></div>
    </section>
    <div id="fr-backfill"></div>
    <div class="row first-run-actions">
      <button class="btn btn-primary" type="button" data-act="done">${t("firstRunSessions.done")}</button>
      <button class="btn btn-ghost" type="button" data-act="skip">${t("firstRunSessions.skip")}</button>
    </div>`;

  void mountBackfill(host.querySelector("#fr-backfill"), { variant: "setup" });

  void apiFetch("/api/harnesses")
    .then((items) => {
      if (host.isConnected) host.querySelector("#fr-tools").innerHTML = toolRows(items).join("");
    })
    .catch((error) => {
      // Even if the connection state can't be read, the notes and the done button still work.
      if (host.isConnected) host.querySelector("#fr-tools").innerHTML = rowHtml({ label: t("firstRunSessions.loadFailedLabel"), help: t("firstRunSessions.loadFailedHelp"), extra: `<details class="set-more"><summary class="muted">${t("firstRunSessions.details")}</summary><div class="muted">${esc(error.message)}</div></details>` });
    });

  host.addEventListener("click", (event) => {
    const act = event.target.closest("[data-act]")?.dataset.act;
    if (act === "done") {
      finish();
      void navigateTo("sessions");
    } else if (act === "skip") {
      finish();
      void navigateTo("dashboard");
    } else if (act === "connect") void navigateTo("harnesses");
  });
}
