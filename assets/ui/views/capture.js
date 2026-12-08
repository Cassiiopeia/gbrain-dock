import { apiFetch, closeModal, esc, features, openModal, renderCurrentView, runAction, showToast, unavailableNote } from "../core.js";
import { t } from "../i18n.js";

function captureCardHtml(capture) {
  return `
      <div class="card">
        <div class="card-title" style="margin-bottom:12px;">${t("capture.01")}</div>
        <div class="between" style="margin-bottom:12px;">
          <div>
            <div><strong>${t("capture.02")}</strong></div>
            <div class="muted">${t("capture.03")}</div>
          </div>
          <label class="switch">
            <input id="cap-sessions" type="checkbox" ${capture.sessions ? "checked" : ""}>
          </label>
        </div>
        <div class="between">
          <div>
            <div><strong>${t("capture.04")}</strong></div>
            <div class="muted">${t("capture.05")}</div>
          </div>
          <label class="switch">
            <input id="cap-mask" type="checkbox" ${capture.maskSecrets ? "checked" : ""}>
          </label>
        </div>
      </div>`;
}

function scheduleCardHtml(capture) {
  return `
      <div class="card">
        <div class="card-title" style="margin-bottom:12px;">${t("capture.06")}</div>
        <div class="field">
          <label for="cap-schedule">${t("capture.07")}</label>
          <select id="cap-schedule" class="select" ${features.summarySchedule ? "" : "disabled"}>
            <option value="daily" ${capture.schedule === "daily" ? "selected" : ""}>${t("capture.08")}</option>
            <option value="hourly" ${capture.schedule === "hourly" ? "selected" : ""}>${t("capture.09")}</option>
            <option value="manual" ${capture.schedule === "manual" ? "selected" : ""}>${t("capture.10")}</option>
          </select>
        </div>
        <div class="field" style="margin-bottom:0;">
          <label for="cap-time">${t("capture.11")}</label>
          <input id="cap-time" class="input" type="time" value="${esc(capture.scheduleTime)}" ${capture.schedule !== "daily" || !features.summarySchedule ? "disabled" : ""}>
        </div>
        ${features.summarySchedule ? "" : unavailableNote(t("capture.20"))}
      </div>`;
}

function worklogCardHtml(worklogs) {
  return `
    <div class="card">
      <div class="card-title" style="margin-bottom:10px;">${t("capture.12")}</div>
      ${features.worklogs ? "" : unavailableNote(t("capture.21"))}
      <div class="table-wrap" ${features.worklogs ? "" : 'style="display:none;"'}>
        <table class="table">
          <thead><tr><th>${t("capture.13")}</th><th>${t("capture.14")}</th><th>${t("capture.15")}</th><th>${t("capture.16")}</th><th></th></tr></thead>
          <tbody>
            ${
              worklogs.length
                ? worklogs
                    .map(
                      (worklog) => `
              <tr>
                <td class="mono">${esc(worklog.date)}</td>
                <td><strong>${esc(worklog.title)}</strong></td>
                <td>${esc(worklog.sessionCount)}${t("capture.22")} <span class="muted">(${esc(worklog.tools.join(", "))})</span></td>
                <td>${esc(worklog.summary)}</td>
                <td><button class="btn btn-sm worklog-view" type="button" data-date="${esc(worklog.date)}" data-id="${esc(worklog.id)}">${t("capture.23")}</button></td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="5" class="muted">${t("capture.24")}</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;
}

function bindCaptureActions(root) {
  const saveCapture = async (patch) => {
    try {
      await apiFetch("/api/capture", { method: "POST", body: JSON.stringify(patch) });
      showToast(t("capture.17"));
    } catch (error) {
      showToast(error.message, "err");
    }
    await renderCurrentView();
  };
  document.getElementById("cap-sessions")?.addEventListener("change", (event) => void saveCapture({ sessions: event.target.checked }));
  document.getElementById("cap-mask")?.addEventListener("change", (event) => void saveCapture({ maskSecrets: event.target.checked }));
  document.getElementById("cap-schedule")?.addEventListener("change", (event) => void saveCapture({ schedule: event.target.value }));
  document.getElementById("cap-time")?.addEventListener("change", (event) => void saveCapture({ scheduleTime: event.target.value }));
  root.querySelectorAll(".worklog-view").forEach((button) => button.addEventListener("click", () => openWorklogModal(button.dataset.date, button.dataset.id)));
}

export async function renderCapture(root) {
  const capture = await apiFetch("/api/capture");
  root.innerHTML = `
    <div class="grid-2">
      ${captureCardHtml(capture)}
      ${scheduleCardHtml(capture)}
    </div>
    ${worklogCardHtml(capture.worklogs)}
  `;
  bindCaptureActions(root);
}

async function openWorklogModal(date, id) {
  try {
    const page = await apiFetch(`/api/worklogs/page?date=${encodeURIComponent(date)}&id=${encodeURIComponent(id)}`);
    openModal({
      title: `${t("capture.18")}${page.date}`,
      bodyHtml: `<pre class="mono" style="white-space:pre-wrap;">${esc(page.markdown)}</pre>`,
      footerButtons: [{ label: t("capture.19"), cls: "btn-primary", onClick: closeModal }],
    });
  } catch (error) {
    // Click handler: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}
