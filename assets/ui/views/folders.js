import { apiFetch, esc, features, fmtTime, renderCurrentView, runAction, showToast, unavailableNote, withBusy } from "../core.js";
import { t } from "../i18n.js";

let pollTimer = null;

const STATUS_META = {
  idle: { label: t("folders.01"), cls: "pill-muted" },
  indexing: { label: t("folders.02"), cls: "pill-info" },
  error: { label: t("folders.03"), cls: "pill-err" },
};

function folderStatusHtml(folder) {
  const meta = STATUS_META[folder.status] ?? STATUS_META.idle;
  return `<span class="pill ${meta.cls}" title="${esc(folder.error ?? "")}">${meta.label}</span>`;
}

/** Engine ingest runs in the background (folders come back "indexing"); the mock finishes at once. */
function ingestMessage(folders, done) {
  return folders.some((folder) => folder.status === "indexing") ? t("folders.04") : done;
}

function countText(folder) {
  return folder.docCount === null || folder.docCount === undefined ? "-" : `${esc(folder.docCount)}${t("folders.05")}`;
}

function timeText(folder) {
  return esc(folder.lastIndexedAt ? fmtTime(folder.lastIndexedAt) : t("folders.06"));
}

function folderButtonsHtml(path, { canRemove, canOpen = true }) {
  return `
                      <div class="row">
                        <button class="btn btn-sm folder-ingest" data-path="${esc(path)}" ${features.ingest ? "" : "disabled"}>${t("folders.07")}</button>
                        ${canOpen ? `<button class="btn btn-sm folder-open" data-path="${esc(path)}">${t("folders.25")}</button>` : ""}
                        ${canRemove ? `<button class="btn btn-danger btn-sm folder-del" data-path="${esc(path)}">${t("folders.26")}</button>` : ""}
                      </div>`;
}

function subfolderRowsHtml(folder) {
  if (!folder.wildcard) return "";
  if (!folder.folders.length) return `<tr><td colspan="5" class="muted" style="padding-left:28px;">${t("folders.08")}</td></tr>`;
  return folder.folders
    .map(
      (sub) => `
                  <tr>
                    <td class="mono muted" style="padding-left:28px;">└ ${esc(sub.path)}</td>
                    <td>${countText(sub)}</td>
                    <td class="muted">${timeText(sub)}</td>
                    <td>${folderStatusHtml(sub)}</td>
                    <td>${folderButtonsHtml(sub.path, { canRemove: false })}</td>
                  </tr>`,
    )
    .join("");
}

function folderRowsHtml(folders) {
  if (!folders.length) return `<tr><td colspan="5" class="muted">${t("folders.09")}</td></tr>`;
  return folders
    .map(
      (folder) => `
                  <tr>
                    <td class="mono">${esc(folder.path)}${folder.isDefault ? ` <span class="pill pill-ok">${t("folders.27")}</span>` : ""}<div class="muted">source: ${esc(folder.source)} · ${esc((folder.extensions ?? []).join(", "))}</div></td>
                    <td>${countText(folder)}</td>
                    <td class="muted">${timeText(folder)}</td>
                    <td>${folderStatusHtml(folder)}</td>
                    <td>${folderButtonsHtml(folder.path, { canRemove: true, canOpen: !folder.wildcard })}</td>
                  </tr>${subfolderRowsHtml(folder)}`,
    )
    .join("");
}

function bindFolderActions(root) {
  const form = document.getElementById("folder-add-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("folder-path-input");
    const trimmed = input.value.trim();
    if (!trimmed) {
      showToast(t("folders.10"), "err");
      input.focus();
      return;
    }
    await withBusy(form.querySelector('button[type="submit"]'), () =>
      runAction("/api/folders", {
        body: JSON.stringify({ path: trimmed }),
        successMessage: t("folders.11"),
        onSuccess: () => {
          input.value = "";
        },
      }),
    );
  });

  const ingestAllBtn = document.getElementById("ingest-all");
  ingestAllBtn?.addEventListener("click", () =>
    withBusy(ingestAllBtn, () =>
      runAction("/api/folders/ingest", { successMessage: (data) => ingestMessage(data, t("folders.12")) }),
    ),
  );

  root.querySelectorAll(".folder-ingest").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, () =>
        runAction("/api/folders/ingest", { body: JSON.stringify({ path: button.dataset.path }), successMessage: (data) => ingestMessage(data, t("folders.13")) }),
      ),
    ),
  );

  root.querySelectorAll(".folder-open").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, async () => {
        try {
          await apiFetch("/api/folders/open", { method: "POST", body: JSON.stringify({ path: button.dataset.path }) });
        } catch (error) {
          // Event handlers have no caller to report to: the toast is the user-visible failure.
          showToast(error.message, "err");
        }
      }),
    ),
  );

  root.querySelectorAll(".folder-del").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, () =>
        runAction("/api/folders", { method: "DELETE", body: JSON.stringify({ path: button.dataset.path }), successMessage: t("folders.14") }),
      ),
    ),
  );
}

export async function renderFolders(root) {
  const folders = await apiFetch("/api/folders");

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">${t("folders.15")}</div>
          <div class="muted">${t("folders.16")}</div>
        </div>
        <button id="ingest-all" class="btn btn-sm" type="button" ${features.ingest ? "" : "disabled"}>${t("folders.17")}</button>
      </div>
      ${features.ingest ? "" : unavailableNote(t("folders.28"))}
      <form id="folder-add-form" class="row" style="margin-bottom:14px;">
        <input id="folder-path-input" class="input" style="flex:1;" placeholder="${t("folders.18")}" />
        <button class="btn btn-primary" type="submit">${t("folders.19")}</button>
      </form>
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>${t("folders.20")}</th><th>${t("folders.21")}</th><th>${t("folders.22")}</th><th>${t("folders.23")}</th><th>${t("folders.24")}</th></tr>
          </thead>
          <tbody>
            ${folderRowsHtml(folders)}
          </tbody>
        </table>
      </div>
    </div>
  `;

  bindFolderActions(root);
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (folders.some((folder) => folder.status === "indexing")) {
    pollTimer = setTimeout(() => {
      if (root.querySelector(".folder-ingest")) void renderCurrentView();
    }, 2000);
  }
}
