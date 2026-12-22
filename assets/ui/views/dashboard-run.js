// Dashboard card that starts a whole maintenance run, with the way to the import of past conversations.

import { navigateTo, runAction, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { isAiMissing } from "./ai-connection.js";

export function runNowCardHtml() {
  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("dashboard.runNowTitle")}</div>
          <div class="muted" id="dash-run-note">${t("dashboard.runNowNote")}</div>
        </div>
        <div class="row">
          <button id="dash-import-past" class="btn btn-ghost btn-sm" type="button">${t("dashboard.importPast")}</button>
          <button id="dash-run-now" class="btn btn-primary btn-sm" type="button">${t("dashboard.runNowBtn")}</button>
        </div>
      </div>
    </div>`;
}

export function bindRunNowCard(root) {
  void isAiMissing().then((hasNoAi) => {
    const note = root.querySelector("#dash-run-note");
    if (hasNoAi && note) note.textContent = t("dashboard.runNowNoteNoAi");
  });
  const run = root.querySelector("#dash-run-now");
  run?.addEventListener("click", () => withBusy(run, () => runAction("/api/maintenance/run", { body: "{}", successMessage: t("dashboard.runNowStarted") })));
  root.querySelector("#dash-import-past")?.addEventListener("click", () => void navigateTo("sessions", { focusId: "ses-sec-backfill" }));
}
