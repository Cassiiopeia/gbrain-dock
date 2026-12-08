import { apiFetch, esc, features, fmtTime, renderCurrentView, runAction, showToast, unavailableNote, withBusy } from "../core.js";
import { t } from "../i18n.js";

function fmtGbrainBuild(build) {
  if (!build) return t("update.01");
  if (build.version) return build.commit ? `${build.version} (${build.commit.slice(0, 7)})` : build.version;
  if (build.commit) return `${t("update.02")}${build.commit.slice(0, 7)}`;
  return t("update.03");
}

function versionCardHtml(updateState) {
  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("update.04")}</div>
          <div class="row" style="margin-top:8px;">
            <span>${t("update.05")} <strong class="mono">${esc(updateState.currentVersion)}</strong></span>
            <span>${t("update.06")} <strong class="mono">${esc(updateState.latestVersion)}</strong></span>
            <span class="pill ${updateState.hasUpdate ? "pill-warn" : "pill-ok"}">${updateState.hasUpdate ? t("update.38") : t("update.39")}</span>
          </div>
          <div class="muted" style="margin-top:6px;">${t("update.07")}${esc(fmtTime(updateState.lastCheckedAt))}${updateState.source ? ` · <span class="mono">${esc(updateState.source)}</span>` : ""}</div>
          ${updateState.error ? `<div class="pill pill-err" style="margin-top:6px;">${t("update.40")}${esc(updateState.error)}</div>` : ""}
        </div>
        <div class="row">
          <button id="upd-check" class="btn btn-sm" type="button">${t("update.08")}</button>
          <button id="upd-apply" class="btn btn-primary btn-sm" type="button" ${updateState.hasUpdate ? "" : "disabled"}>${t("update.09")}</button>
        </div>
      </div>
      ${
        updateState.progressPct > 0
          ? `<div class="progress-track" style="margin-top:14px;"><div class="progress-fill" style="width:${updateState.progressPct}%;"></div></div>`
          : ""
      }
      ${updateState.releaseNotes ? `<pre class="code-block" style="margin-top:12px;">${esc(updateState.releaseNotes)}</pre>` : ""}
    </div>`;
}

function updateSettingsCardHtml(updateState) {
  return `
    <div class="card">
      <div class="card-title" style="margin-bottom:12px;">${t("update.10")}</div>
      <div class="between" style="margin-bottom:12px;">
        <div>
          <div><strong>${t("update.11")}</strong></div>
          <div class="muted">${t("update.12")}</div>
        </div>
        <label class="switch">
          <input id="upd-auto" type="checkbox" ${updateState.auto ? "checked" : ""}>
        </label>
      </div>
      <div class="field" style="max-width:260px;margin-bottom:0;">
        <label for="upd-channel">${t("update.13")}</label>
        <select id="upd-channel" class="select" ${features.updateChannel ? "" : "disabled"}>
          <option value="stable" ${updateState.channel === "stable" ? "selected" : ""}>${t("update.14")}</option>
          <option value="beta" ${updateState.channel === "beta" ? "selected" : ""}>${t("update.15")}</option>
        </select>
        ${features.updateChannel ? "" : unavailableNote(t("update.41"))}
      </div>
    </div>`;
}

function gbrainCardHtml(gbrain, errorText) {
  if (errorText) {
    return `
      <div class="card">
        <div class="card-title">${t("update.16")}</div>
        <div class="muted" style="margin-top:6px;">${esc(errorText)}</div>
      </div>`;
  }
  const busy = Boolean(gbrain.inProgress);
  const isPinned = gbrain.channel !== "stable";
  const statusPill = busy
    ? `<span class="pill pill-info">${gbrain.inProgress.action === "rollback" ? t("update.42") : t("update.43")} (${esc(gbrain.inProgress.phase)})</span>`
    : `<span class="pill ${gbrain.updateAvailable ? "pill-warn" : "pill-ok"}">${gbrain.updateAvailable ? t("update.38") : t("update.39")}</span>`;

  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("update.16")}</div>
          <div class="row" style="margin-top:8px;">
            <span>${t("update.17")} <strong class="mono">${esc(fmtGbrainBuild(gbrain.current))}</strong></span>
            <span>${t("update.06")} <strong class="mono">${esc(fmtGbrainBuild(gbrain.latest))}</strong></span>
            ${statusPill}
          </div>
          <div class="muted" style="margin-top:6px;">
            ${t("update.18")} <span class="mono">${esc(gbrain.channel)}</span> ${t("update.19")}${esc(fmtTime(gbrain.lastCheckAt))}
            ${gbrain.rollbackTo ? ` ${t("update.44")} <span class="mono">${esc(fmtGbrainBuild(gbrain.rollbackTo))}</span>` : ""}
          </div>
          ${gbrain.lastCheckError ? `<div class="pill pill-err" style="margin-top:6px;">${t("update.40")}${esc(gbrain.lastCheckError)}</div>` : ""}
          ${gbrain.autoHold ? `<div class="pill pill-warn" style="margin-top:6px;">${t("update.45")}${esc(gbrain.autoHold)}</div>` : ""}
          ${gbrain.lastResult?.error ? `<div class="pill pill-err" style="margin-top:6px;">${t("update.46")}${esc(gbrain.lastResult.error)}</div>` : ""}
        </div>
        <div class="row">
          <button id="gb-check" class="btn btn-sm" type="button" ${busy ? "disabled" : ""}>${t("update.08")}</button>
          <button id="gb-apply" class="btn btn-primary btn-sm" type="button" ${busy || !gbrain.updateAvailable ? "disabled" : ""}>${t("update.09")}</button>
          <button id="gb-rollback" class="btn btn-danger btn-sm" type="button" ${busy || !gbrain.rollbackTo ? "disabled" : ""}>${t("update.20")}</button>
        </div>
      </div>

      <div class="between" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
        <div>
          <div><strong>${t("update.21")}</strong></div>
          <div class="muted">${t("update.22")}</div>
        </div>
        <label class="switch">
          <input id="gb-auto" type="checkbox" ${gbrain.autoUpdate ? "checked" : ""}>
        </label>
      </div>

      <form id="gb-pin-form" class="row" style="margin-top:12px;align-items:flex-end;">
        <div class="field" style="flex:1;min-width:220px;margin-bottom:0;">
          <label for="gb-channel">${t("update.23")}</label>
          <input id="gb-channel" class="input mono" type="text" value="${esc(gbrain.channel)}" placeholder="${t("update.24")}">
        </div>
        <button class="btn btn-sm" type="submit">${t("update.25")}</button>
        ${isPinned ? `<button id="gb-unpin" class="btn btn-ghost btn-sm" type="button">${t("update.47")}</button>` : ""}
      </form>
    </div>`;
}

function bindUpdateActions() {
  const updateAction = (btn, path, body, message) => withBusy(btn, () => runAction(path, { body, successMessage: message }));

  const checkBtn = document.getElementById("upd-check");
  checkBtn?.addEventListener("click", () => updateAction(checkBtn, "/api/update/check", "{}", t("update.26")));

  const applyBtn = document.getElementById("upd-apply");
  applyBtn?.addEventListener("click", () => updateAction(applyBtn, "/api/update/apply", "{}", t("update.27")));

  document.getElementById("upd-auto")?.addEventListener("change", (event) =>
    runAction("/api/update/settings", { body: JSON.stringify({ auto: event.target.checked }), successMessage: t("update.28") }),
  );
  document.getElementById("upd-channel")?.addEventListener("change", (event) =>
    runAction("/api/update/settings", { body: JSON.stringify({ channel: event.target.value }), successMessage: `${t("update.29", { value: event.target.value })}` }),
  );

  const gbCheckBtn = document.getElementById("gb-check");
  gbCheckBtn?.addEventListener("click", () => updateAction(gbCheckBtn, "/api/gbrain/update/check", "{}", t("update.30")));

  const gbApplyBtn = document.getElementById("gb-apply");
  gbApplyBtn?.addEventListener("click", () => updateAction(gbApplyBtn, "/api/gbrain/update/apply", "{}", t("update.31")));

  const gbRollbackBtn = document.getElementById("gb-rollback");
  gbRollbackBtn?.addEventListener("click", () => updateAction(gbRollbackBtn, "/api/gbrain/update/rollback", "{}", t("update.32")));

  document.getElementById("gb-auto")?.addEventListener("change", async (event) => {
    try {
      await apiFetch("/api/gbrain/update/settings", { method: "POST", body: JSON.stringify({ autoUpdate: event.target.checked }) });
      showToast(t("update.33"));
    } catch (error) {
      showToast(error.message, "err");
    }
    await renderCurrentView();
  });

  const pinForm = document.getElementById("gb-pin-form");
  pinForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("gb-channel");
    const channel = input.value.trim();
    if (!channel) {
      showToast(t("update.34"), "err");
      input.focus();
      return;
    }
    await withBusy(pinForm.querySelector('button[type="submit"]'), () =>
      runAction("/api/gbrain/update/settings", {
        body: JSON.stringify({ channel }),
        successMessage: channel === "stable" ? t("update.35") : `${t("update.36", { channel })}`,
      }),
    );
  });

  const unpinBtn = document.getElementById("gb-unpin");
  unpinBtn?.addEventListener("click", () =>
    updateAction(unpinBtn, "/api/gbrain/update/settings", JSON.stringify({ channel: "stable" }), t("update.37")),
  );
}

export async function renderUpdate(root) {
  const [updateState, gbrainResult] = await Promise.all([
    apiFetch("/api/update"),
    apiFetch("/api/gbrain/update").then(
      (data) => ({ data, error: null }),
      (error) => ({ data: null, error: error.message }),
    ),
  ]);

  root.innerHTML = `
    ${versionCardHtml(updateState)}
    ${updateSettingsCardHtml(updateState)}
    ${gbrainCardHtml(gbrainResult.data, gbrainResult.error)}
  `;

  bindUpdateActions();
}
