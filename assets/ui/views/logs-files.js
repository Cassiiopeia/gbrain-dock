// The log screen's file card: where each log is, how big it is, the way to open the folder and the support export.

import { apiFetch, downloadFromApi, esc, fmtBytes, fmtTime, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { SOURCE_LABELS } from "./log-format.js";
import { showFailedBody, skelBody } from "../loader.js";

export function logFilesCardHtml() {
  return `
    <div id="log-files" class="card" aria-busy="true">
      <div class="card-header">
        <span class="card-title">${t("logsFiles.cardTitle")}</span>
        <div class="row">
          <button class="btn btn-sm" type="button" id="log-open-folder">${t("logsFiles.openFolder")}</button>
        </div>
      </div>
      <div class="log-files-body">${skelBody([90, 70], { label: t("logsFiles.loading") })}</div>
    </div>`;
}

function sourceRowHtml(source) {
  const files = source.files.length
    ? source.files.map((file) => `<div class="mono">${esc(file.name)} <span class="muted">· ${esc(fmtBytes(file.size))} · ${esc(fmtTime(file.modifiedAt))}</span></div>`).join("")
    : `<span class="muted">${t("logsFiles.noneYet")}</span>`;
  return `<tr><td><strong>${esc(SOURCE_LABELS[source.id] ?? source.label)}</strong><div class="muted">${esc(source.about)}</div></td><td>${files}</td></tr>`;
}

/** Downloads the support zip (log files, merged log, settings, status summary). Used by the "Collect logs" button above the log screen. */
export async function exportLogs(button) {
  await withBusy(button, async () => {
    try {
      const { filename, size } = await downloadFromApi("/api/logs/export");
      showToast(t("logsFiles.exported", { filename, size: fmtBytes(size) }));
    } catch (error) {
      showToast(error.message, "err");
    }
  });
}

export async function mountLogFilesCard(card, signal, attempt = 0) {
  if (!card) return;
  if (attempt === 0) card.querySelector("#log-open-folder").addEventListener("click", (event) =>
    withBusy(event.currentTarget, async () => {
      try {
        const opened = await apiFetch("/api/logs/open", { method: "POST", body: "{}" });
        showToast(t("logsFiles.opened", { path: opened.opened }));
      } catch (error) {
        showToast(error.message, "err");
      }
    }),
  );
  const body = card.querySelector(".log-files-body");
  const placeholderHtml = skelBody([90, 70], { label: t("logsFiles.loading") });
  try {
    const files = await apiFetch("/api/logs/files", { signal });
    if (!card.isConnected) return;
    card.removeAttribute("aria-busy");
    body.innerHTML = `
      <div class="muted" style="margin-bottom:8px;">${t("logsFiles.folderLabel")} <span class="mono">${esc(files.dir)}</span> · ${t("logsFiles.rotationNote")}</div>
      <div class="table-wrap"><table class="table"><thead><tr><th>${t("logsFiles.colLog")}</th><th>${t("logsFiles.colFiles")}</th></tr></thead><tbody>${files.sources.map(sourceRowHtml).join("")}</tbody></table></div>
      ${files.other.length ? `<div class="muted" style="margin-top:8px;">${t("logsFiles.otherFiles")} ${files.other.map((file) => `${esc(file.name)} (${esc(fmtBytes(file.size))})`).join(", ")}</div>` : ""}
      <div class="muted" style="margin-top:8px;">${t("logsFiles.collectNote")}</div>`;
  } catch (error) {
    if (error.name === "AbortError") return;
    card.removeAttribute("aria-busy");
    showFailedBody(body, error, { signal, attempt, placeholderHtml, load: (next) => mountLogFilesCard(card, signal, next) });
  }
}
