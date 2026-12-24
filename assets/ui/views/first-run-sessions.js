// First-run sessions step: lists the connected AI tools and says how sessions are saved, as the settings really are
// (session storage off: it says nothing is saved). One button ends the setup: "Done" goes to the sessions screen.

import { showToast, apiFetch, esc, navigateTo } from "../core.js";
import { t } from "../i18n.js";
import { rowHtml, sectionHtml, toggleHtml } from "./set-rows.js";
import { mountBackfill } from "./backfill.js";
import { loadSessionStorageState } from "./session-storage-state.js";
import { isAiMissing } from "./ai-connection.js";

/** The lines under "How sessions are saved": what is true for the current settings; none when the settings could not be read. */
function noteLines({ isSessionStorageOn, isSecretMaskingOn }, hasNoAi) {
  if (isSessionStorageOn === null) return [];
  if (!isSessionStorageOn) return [t("firstRunSessions.noteNotSaved")];
  const maskNote = isSecretMaskingOn === null ? [] : [t(isSecretMaskingOn ? "firstRunSessions.noteMasked" : "firstRunSessions.noteMaskedOff")];
  return [t("firstRunSessions.noteSaved"), t(hasNoAi ? "firstRunSessions.noteSearchable" : "firstRunSessions.noteSummarized"), ...maskNote];
}

/** "Open settings" is offered only when a line sends the reader there (session storage or masking is off). */
const shouldOfferSettingsButton = ({ isSessionStorageOn, isSecretMaskingOn }) => isSessionStorageOn === false || (isSessionStorageOn === true && isSecretMaskingOn === false);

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
  host.innerHTML = `
    <div id="fr-tools-section">${sectionHtml({ title: t("firstRunSessions.toolsTitle") }, [`<div class="set-row"><div class="set-text"><div class="set-help">${t("firstRunSessions.loading")}</div></div></div>`])}</div>
    <div id="fr-notes"></div>
    <div id="fr-autosave"></div>
    <div id="fr-backfill"></div>
    <div class="row" id="fr-ai" hidden><span class="muted">${t("firstRunSessions.aiLater")}</span><button class="btn btn-sm" type="button" data-act="ai">${t("firstRunSessions.connectAi")}</button></div>
    <div class="row first-run-actions">
      <button class="btn btn-primary" type="button" data-act="done" disabled>${t("firstRunSessions.done")}</button>
    </div>`;

  void mountBackfill(host.querySelector("#fr-backfill"), { variant: "setup" });

  // The tools line and the notes both depend on the real session storage setting, so they are drawn together
  const storage = loadSessionStorageState();
  const toolRowsResult = apiFetch("/api/harnesses").then((items) => toolRows(items), (error) => [rowHtml({ label: t("firstRunSessions.loadFailedLabel"), help: t("firstRunSessions.loadFailedHelp"), extra: `<details class="set-more"><summary class="muted">${t("firstRunSessions.details")}</summary><div class="muted">${esc(error.message)}</div></details>` })]);
  void Promise.all([storage, toolRowsResult, isAiMissing()]).then(([state, rows, hasNoAi]) => {
    if (!host.isConnected) return;
    // Ending the step before the saving switch exists would leave saving off
    host.querySelector('[data-act="done"]').disabled = false;
    host.querySelector("#fr-ai").hidden = !hasNoAi;
    const about = state.isSessionStorageOn === true ? t("firstRunSessions.toolsAbout") : state.isSessionStorageOn === false ? t("firstRunSessions.toolsAboutOff") : "";
    host.querySelector("#fr-tools-section").innerHTML = sectionHtml({ title: t("firstRunSessions.toolsTitle"), about }, rows);
    // Offered on: the button that ends the setup turns saving on unless the person switches it off here
    if (state.isSessionStorageOn) host.querySelector("#fr-autosave").innerHTML = `<section class="set-section"><div class="card set-card">${rowHtml({ label: t("firstRunSessions.autoSaveLabel"), control: toggleHtml("fr-autosave-on", true, t("firstRunSessions.autoSaveLabel")) })}</div></section>`;
    const lines = noteLines(state, hasNoAi);
    if (!lines.length) return;
    const enable = state.isSessionStorageOn && state.isSecretMaskingOn === false
      ? `<button class="btn btn-primary btn-sm" type="button" data-act="mask">${t("firstRunSessions.enableMask")}</button>` : "";
    const settingsButton = shouldOfferSettingsButton(state) ? `<div class="row">${enable}<button class="btn btn-sm" type="button" data-act="settings">${t("firstRunSessions.openSettings")}</button></div>` : "";
    host.querySelector("#fr-notes").innerHTML = `
      <section class="set-section">
        <h3 class="set-heading">${t("firstRunSessions.notesTitle")}</h3>
        <div class="card"><ul class="first-run-notes">${lines.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>${settingsButton}</div>
      </section>`;
  });

  // Both buttons that end the setup keep what the saving switch says
  const endSetup = async (view, options) => {
    const autoSave = host.querySelector("#fr-autosave-on");
    if (autoSave) await apiFetch("/api/capture", { method: "POST", body: JSON.stringify({ autoSave: autoSave.checked }) }).catch((error) => showToast(error.message, "err"));
    finish();
    void navigateTo(view, options);
  };

  host.addEventListener("click", (event) => {
    const act = event.target.closest("[data-act]")?.dataset.act;
    if (act === "mask") {
      const button = event.target.closest("button");
      button.disabled = true;
      void apiFetch("/api/capture", { method: "POST", body: JSON.stringify({ maskSecrets: true }) }).then(() => {
        if (!host.isConnected) return;
        host.querySelector(".first-run-notes li:last-child").textContent = t("firstRunSessions.noteMasked");
        button.remove();
      }).catch((error) => {
        button.disabled = false;
        showToast(error.message, "err");
      });
    }
    if (act === "done") void endSetup("sessions");
    else if (act === "ai") void endSetup("settings", { focusId: "set-nav-llm" });
    else if (act === "connect") void navigateTo("harnesses");
    else if (act === "settings") void navigateTo("settings", { focusId: "set-sec-store" });
  });
}
