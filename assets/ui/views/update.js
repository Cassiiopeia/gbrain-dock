import { startGbrainUpdate } from "./gbrain-apply.js";
import { bindGbrainResult, gbrainResultHtml } from "./gbrain-result.js";
import { apiFetch, closeModal, esc, features, fmtTime, navigateTo, openModal, productName, renderCurrentView, runAction, showToast, updateNavBadge, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { saidReason, t } from "../i18n.js";
import { skelCard, slot } from "../loader.js";
import { buildSummary, scheduleText } from "../update-summary.js";
import { openWhatsNew } from "./whats-new.js";
import { watchUpdate } from "../update-banner.js";

const SUMMARY_ICON = { ok: "statusOk", warn: "statusWarn", info: "statusInfo", err: "statusErr" };

function fmtGbrainBuild(build) {
  if (!build) return t("update.notInstalled");
  if (build.version) return build.commit ? `${build.version} (${build.commit.slice(0, 7)})` : build.version;
  if (build.commit) return t("update.commitShort", { commit: build.commit.slice(0, 7) });
  return t("update.unknown");
}

/** Explains what a card updates and where the new version comes from. */
function cardIntro(text) {
  return `<div class="muted" style="margin-top:4px;">${text}</div>`;
}

/** Check interval select; a saved value outside the list is kept as an extra option. */
function intervalSelectHtml(id, hours, choices) {
  const list = choices.includes(hours) ? choices : [...choices, hours].sort((a, b) => a - b);
  return `
      <div class="between" style="margin-top:12px;">
        <div>
          <label for="${id}"><strong>${t("update.checkInterval")}</strong></label>
          <div class="muted">${t("update.checkOnStart")}</div>
        </div>
        <select id="${id}" class="select" style="width:auto;">${list.map((h) => `<option value="${h}" ${h === hours ? "selected" : ""}>${t("update.everyHours", { hours: h })}</option>`).join("")}</select>
      </div>`;
}

function appAutoHtml(updateState) {
  const schedule = updateState.autoCheck ? scheduleText({ ...updateState.autoCheck, auto: updateState.auto }, fmtTime) : "";
  const note = updateState.autoCheck && !updateState.autoCheck.explicit ? ` · ${t("update.defaultNote")}` : "";
  return `
      <div class="between between-switch" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
        <div>
          <div><strong>${t("update.appAutoTitle", { product: productName() })}</strong></div>
          <div class="muted">${updateState.auto ? t("update.appAutoOn", { product: productName() }) : t("update.appAutoOff")}</div>
          ${schedule ? `<div class="muted" style="margin-top:4px;">${esc(schedule)}${note}</div>` : ""}
        </div>
        <label class="switch">
          <input id="upd-auto" aria-label="${esc(t("update.appAutoTitle", { product: productName() }))}" type="checkbox" ${updateState.auto ? "checked" : ""}>
        </label>
      </div>
      ${intervalSelectHtml("upd-interval", updateState.autoCheck?.intervalHours ?? 1, [1, 3, 6, 12, 24])}`;
}

/** The release channel choice exists only in builds that support it; everywhere else it is not drawn at all. */
function appChannelHtml(updateState) {
  if (!features.updateChannel) return "";
  return `
      <div class="field" style="max-width:260px;margin:14px 0 0;">
        <label for="upd-channel">${t("update.channel")}</label>
        <select id="upd-channel" class="select">
          <option value="stable" ${updateState.channel === "stable" ? "selected" : ""}>${t("update.channelStable")}</option>
          <option value="beta" ${updateState.channel === "beta" ? "selected" : ""}>${t("update.channelBeta")}</option>
        </select>
      </div>`;
}

const canRollBack = (updateState) => typeof updateState.rollbackVersion === "string" && !updateState.updating;

/** "Up to date" is said only after a check that succeeded. */
const versionPillHtml = (updateState) =>
  updateState.updating
    ? `<span class="pill pill-info">${t("update.updating")}</span>`
    : !updateState.hasUpdate && updateState.latestVersion !== "-" && !updateState.error
      ? `<span class="pill pill-ok">${t("update.upToDate")}</span>`
      : "";

function versionCardHtml(updateState) {
  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("update.appCardTitle", { product: productName() })}</div>
          ${cardIntro(t("update.appIntro", { product: productName() }))}
          <div class="row" style="margin-top:8px;">
            <span>${t("update.currentVersion")}: <strong class="mono">${esc(updateState.currentVersion)}</strong></span>
            <span>${t("update.latestVersion")}: <strong class="mono">${esc(updateState.latestVersion)}</strong></span>
            ${versionPillHtml(updateState)}
          </div>
          <div class="muted" style="margin-top:6px;">${t("update.lastChecked")}: ${esc(fmtTime(updateState.lastCheckedAt))}${updateState.source ? ` · <span class="mono">${esc(updateState.source)}</span>` : ""}</div>
          ${updateState.autoCheck?.hold ? `<div class="pill pill-err" style="margin-top:6px;white-space:normal;">${t("update.autoHeld", { version: esc(updateState.autoCheck.hold.version), until: esc(fmtTime(updateState.autoCheck.hold.until)), reason: esc(saidReason(updateState.autoCheck.hold.why, updateState.autoCheck.hold.reason)) })}</div>` : ""}
          ${updateState.error ? `<div class="pill pill-err" style="margin-top:6px;">${t("update.checkFailed", { error: esc(updateState.error) })}</div>` : ""}
          ${updateState.lastUpdate && updateState.lastUpdate.outcome !== "updated" ? `<div class="pill pill-err" style="margin-top:6px;">${t("update.lastUpdate", { version: esc(updateState.lastUpdate.targetVersion), outcome: updateState.lastUpdate.outcome === "rolled_back" ? t("update.outcomeRolledBack") : t("update.outcomeFailed") })}${updateState.lastUpdate.error ? ` — ${esc(saidReason(updateState.lastUpdate.errorWhy, updateState.lastUpdate.error))}` : ""}</div>` : ""}
        </div>
        <div class="row">
          <button class="btn btn-sm" type="button" data-whats-new="panel">${t("whatsNew.title")}</button>
          <button id="upd-check" class="btn btn-sm" type="button">${t("update.checkBtn")}</button>
          ${canRollBack(updateState) ? `<button id="upd-rollback" class="btn btn-danger btn-sm" type="button">${updateState.rollbackVersion ? t("update.appRollbackTo", { version: esc(updateState.rollbackVersion) }) : t("update.appRollback")}</button>` : ""}
          ${
            updateState.manualUrl
              ? `<a id="upd-download" class="btn btn-primary btn-sm" href="${esc(updateState.manualUrl)}" target="_blank" rel="noopener">${t("update.downloadBtn")}</a>`
              : `<button id="upd-apply" class="btn btn-primary btn-sm" type="button" ${updateState.hasUpdate && !updateState.updating ? "" : "disabled"}>${t("update.applyBtn")}</button>`
          }
        </div>
      </div>
      ${updateState.manualUrl ? `<div class="muted" style="margin-top:8px;">${t("update.manualNote", { product: productName() })}</div>` : ""}
      ${canRollBack(updateState) ? `<div class="muted" style="margin-top:8px;">${t("update.appRollbackNote")}</div>` : ""}
      ${
        updateState.progressPct > 0
          ? `<div class="progress-track" style="margin-top:14px;"><div class="progress-fill" style="width:${updateState.progressPct}%;"></div></div>`
          : ""
      }
      ${updateState.releaseNotes ? `<pre class="code-block" style="margin-top:12px;">${esc(updateState.releaseNotes)}</pre>` : ""}
      ${appAutoHtml(updateState)}
      ${appChannelHtml(updateState)}
    </div>`;
}

function gbrainIntro(channel) {
  const source = channel === "stable" ? t("update.gbrainSourceStable") : t("update.gbrainSourcePinned", { channel: esc(channel) });
  return t("update.gbrainIntro", { source });
}

function gbrainCardHtml(gbrain, errorText) {
  if (errorText) {
    return `
      <div class="card">
        <div class="card-title">${t("update.gbrainCardTitle")}</div>
        ${cardIntro(gbrainIntro("stable"))}
        <div class="muted" style="margin-top:6px;">${esc(errorText)}</div>
        <button id="gb-retry" class="btn btn-sm" type="button" style="margin-top:10px;">${t("update.retry")}</button>
      </div>`;
  }
  // A gbrain the user installed and keeps as is: no Update, no automatic update, no rollback from here
  if (gbrain.isUpdateBlocked) {
    return `
      <div class="card">
        <div class="card-title">${t("update.gbrainCardTitle")}</div>
        ${cardIntro(t("update.gbrainUserOwned", { product: esc(productName()) }))}
        <div class="row" style="margin-top:8px;"><span>${t("update.installedVersion")}: <strong class="mono">${esc(fmtGbrainBuild(gbrain.current))}</strong></span></div>
        <button id="gb-change-choice" class="btn btn-sm" type="button" style="margin-top:10px;">${t("update.gbrainUserOwnedChange")}</button>
      </div>`;
  }
  const busy = Boolean(gbrain.inProgress);
  const isPinned = gbrain.channel !== "stable";
  const statusPill = busy
    ? `<span class="pill pill-info">${gbrain.inProgress.action === "rollback" ? t("update.rollingBack") : t("update.updating")} (${t(`update.phase.${gbrain.inProgress.phase}`)})</span>`
    : gbrain.isRestoreNeeded
      ? `<span class="pill pill-err">${t("core.restoreNeeded")}</span>`
    : !gbrain.current
      ? `<span class="pill pill-warn">${t("update.notInstalled")}</span>`
      : gbrain.updateAvailable
        ? `<span class="pill pill-warn">${t("update.updateAvailable")}</span>`
        : gbrain.lastCheckAt && !gbrain.lastCheckError
          ? `<span class="pill pill-ok">${t("update.upToDate")}</span>`
          : "";

  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">${t("update.gbrainCardTitle")}</div>
          ${cardIntro(gbrainIntro(gbrain.channel))}
          <div class="row" style="margin-top:8px;">
            <span>${t("update.installedVersion")}: <strong class="mono">${esc(fmtGbrainBuild(gbrain.current))}</strong></span>
            <span>${t("update.latestVersion")}: <strong class="mono">${gbrain.latest ? esc(fmtGbrainBuild(gbrain.latest)) : "-"}</strong></span>
            ${statusPill}
          </div>
          <div class="muted" style="margin-top:6px;">
            ${t("update.tracking")}: <span class="mono">${esc(gbrain.channel)}</span> · ${t("update.lastChecked")}: ${esc(fmtTime(gbrain.lastCheckAt))}
            ${gbrain.rollbackTo ? ` · ${t("update.backup")}: <span class="mono">${esc(fmtGbrainBuild(gbrain.rollbackTo))}</span>` : ""}
          </div>
          ${gbrain.lastCheckError ? `<div class="pill pill-err" style="margin-top:6px;">${t("update.checkFailed", { error: esc(gbrain.lastCheckError) })}</div>` : ""}
          ${gbrain.autoHold && !gbrain.isRestoreNeeded ? `<div class="pill pill-warn" style="margin-top:6px;white-space:normal;">${t("update.gbrainAutoHeld", { reason: esc(saidReason(gbrain.autoHoldWhy, gbrain.autoHold)) })}</div>` : ""}
          ${gbrainResultHtml(gbrain.lastResult, Boolean(gbrain.rollbackTo), gbrain.isRestoreNeeded)}
        </div>
        <div class="row">
          <button id="gb-check" class="btn btn-sm" type="button" ${busy ? "disabled" : ""}>${t("update.checkBtn")}</button>
          ${gbrain.isRestoreNeeded ? "" : `<button id="gb-apply" class="btn btn-primary btn-sm" type="button" ${busy || !gbrain.updateAvailable ? "disabled" : ""}>${t("update.applyBtn")}</button>`}
          <button id="gb-rollback" class="btn ${gbrain.isRestoreNeeded ? "btn-primary" : "btn-danger"} btn-sm" type="button" ${busy || !gbrain.rollbackTo ? "disabled" : ""}>${t("update.rollbackBtn")}</button>
        </div>
      </div>

      <div class="between between-switch" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
        <div>
          <div><strong>${t("update.gbrainAutoTitle")}</strong></div>
          <div class="muted">${t("update.gbrainAutoDesc")}</div>
          ${gbrain.checkIntervalHours ? `<div class="muted" style="margin-top:4px;">${esc(scheduleText({ intervalHours: gbrain.checkIntervalHours, lastCheckAt: gbrain.lastCheckAt, nextCheckAt: gbrain.nextCheckAt, auto: gbrain.autoUpdate }, fmtTime))}</div>` : ""}
        </div>
        <label class="switch">
          <input id="gb-auto" aria-label="${esc(t("update.gbrainAutoTitle"))}" type="checkbox" ${gbrain.autoUpdate ? "checked" : ""}>
        </label>
      </div>
      ${intervalSelectHtml("gb-interval", gbrain.checkIntervalHours ?? 24, [3, 6, 12, 24, 48])}

      <details style="margin-top:12px;" ${isPinned ? "open" : ""}>
      <summary class="muted" style="cursor:pointer;">${t("update.advancedPin")}</summary>
      <form id="gb-pin-form" class="row" style="margin-top:12px;align-items:flex-end;">
        <div class="field" style="flex:1;min-width:220px;margin-bottom:0;">
          <label for="gb-channel">${t("update.pinLabel")}</label>
          <input id="gb-channel" class="input mono" type="text" value="${esc(gbrain.channel)}" placeholder="${t("update.pinPlaceholder")}">
        </div>
        <button class="btn btn-sm" type="submit">${t("update.pinApply")}</button>
        ${isPinned ? `<button id="gb-unpin" class="btn btn-ghost btn-sm" type="button">${t("update.unpinBtn")}</button>` : ""}
      </form>
      </details>
    </div>`;
}

const updateAction = (btn, path, body, message) => withBusy(btn, () => runAction(path, { body, successMessage: message }));

function bindAppUpdateActions() {

  const checkBtn = document.getElementById("upd-check");
  checkBtn?.addEventListener("click", () => updateAction(checkBtn, "/api/update/check", "{}", t("update.checkDone")));

  const applyBtn = document.getElementById("upd-apply");
  applyBtn?.addEventListener("click", () =>
    withBusy(applyBtn, () =>
      runAction("/api/update/apply", {
        body: "{}",
        // The engine updates in the background and restarts the app: the banner follows it and reloads this page afterwards.
        onSuccess: (state) => state.updating && watchUpdate(state.currentVersion),
        // "Applied" only when the answer says a new version was installed (progress 100).
        successMessage: (state) => {
          if (state.updating) return t("update.appStarted", { product: productName() });
          if (state.manualUrl) return t("update.manualNote", { product: productName() });
          return state.progressPct === 100 ? t("update.applied") : t("update.upToDate");
        },
      }),
    ),
  );

  const rollbackBtn = document.getElementById("upd-rollback");
  rollbackBtn?.addEventListener("click", () =>
    withBusy(rollbackBtn, () =>
      runAction("/api/update/apply", {
        body: JSON.stringify({ rollback: true }),
        onSuccess: (state) => state.updating && watchUpdate(state.currentVersion),
        successMessage: t("update.appRollbackStarted"),
      }),
    ),
  );

  document.getElementById("upd-auto")?.addEventListener("change", (event) =>
    runAction("/api/update/settings", { body: JSON.stringify({ auto: event.target.checked }), successMessage: t("update.autoChanged") }),
  );
  document.getElementById("upd-interval")?.addEventListener("change", (event) =>
    runAction("/api/update/settings", { body: JSON.stringify({ checkIntervalHours: Number(event.target.value) }), successMessage: t("update.intervalChanged") }),
  );
  document.getElementById("upd-channel")?.addEventListener("change", (event) =>
    runAction("/api/update/settings", { body: JSON.stringify({ channel: event.target.value }), successMessage: t("update.channelChanged", { channel: event.target.value }) }),
  );
}

/** Going back also takes the brain folder back in time: said, with the date, before anything starts. */
function confirmGbrainRollback(button, backupAt) {
  openModal({
    title: t("update.rollbackBtn"),
    bodyHtml: `<p>${esc(t("update.rollbackConfirm", { date: fmtTime(backupAt) }))}</p>`,
    footerButtons: [
      { label: t("brains.cancel"), onClick: closeModal },
      {
        label: t("update.rollbackBtn"),
        cls: "btn-danger",
        onClick: () => {
          closeModal();
          void updateAction(button, "/api/gbrain/update/rollback", "{}", t("update.rollbackStarted"));
        },
      },
    ],
  });
}

function bindGbrainUpdateActions(rollbackTo) {
  document.getElementById("gb-retry")?.addEventListener("click", () => void renderCurrentView());
  document.getElementById("gb-change-choice")?.addEventListener("click", () => navigateTo("existing-gbrain"));
  const gbCheckBtn = document.getElementById("gb-check");
  gbCheckBtn?.addEventListener("click", () => updateAction(gbCheckBtn, "/api/gbrain/update/check", "{}", t("update.gbrainChecked")));

  const gbApplyBtn = document.getElementById("gb-apply");
  gbApplyBtn?.addEventListener("click", () => startGbrainUpdate(gbApplyBtn));

  const gbRollbackBtn = document.getElementById("gb-rollback");
  gbRollbackBtn?.addEventListener("click", () => confirmGbrainRollback(gbRollbackBtn, rollbackTo.createdAt));

  document.getElementById("gb-interval")?.addEventListener("change", async (event) => {
    try {
      await apiFetch("/api/gbrain/update/settings", { method: "POST", body: JSON.stringify({ checkIntervalHours: Number(event.target.value) }) });
      showToast(t("update.gbrainIntervalChanged"));
    } catch (error) {
      showToast(error.message, "err");
    }
    await renderCurrentView();
  });
  document.getElementById("gb-auto")?.addEventListener("change", async (event) => {
    try {
      await apiFetch("/api/gbrain/update/settings", { method: "POST", body: JSON.stringify({ autoUpdate: event.target.checked }) });
      showToast(t("update.gbrainAutoChanged"));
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
      showToast(t("update.pinRequired"), "err");
      input.focus();
      return;
    }
    await withBusy(pinForm.querySelector('button[type="submit"]'), () =>
      runAction("/api/gbrain/update/settings", {
        body: JSON.stringify({ channel }),
        successMessage: channel === "stable" ? t("update.trackStable") : t("update.pinned", { channel }),
      }),
    );
  });

  const unpinBtn = document.getElementById("gb-unpin");
  unpinBtn?.addEventListener("click", () =>
    updateAction(unpinBtn, "/api/gbrain/update/settings", JSON.stringify({ channel: "stable" }), t("update.unpinned")),
  );
}

/** The top line follows both cards: each fills in its data as it arrives, the line is redrawn from what is known. */
function summaryHtml(known) {
  const { text, tone } = buildSummary(known);
  return `<div class="update-summary update-summary-${tone}" role="status">${icon(SUMMARY_ICON[tone] ?? "statusInfo", { size: 18 })}<strong>${esc(text)}</strong></div>`;
}

const GBRAIN_PROGRESS_POLL_MILLISECONDS = 2000;

/** Asks again while gbrain updates or rolls back; a failed read (server restarting) is retried. */
function followGbrainUpdate(signal, redraw) {
  setTimeout(async () => {
    if (signal.aborted) return;
    try {
      redraw(await apiFetch("/api/gbrain/update", { signal }));
    } catch {
      if (!signal.aborted) followGbrainUpdate(signal, redraw);
    }
  }, GBRAIN_PROGRESS_POLL_MILLISECONDS);
}

export async function renderUpdate(root, ctx) {
  ctx.frame(`
    ${slot("update-summary", summaryHtml({ app: null, gbrain: null, gbrainError: null }))}
    ${slot("update-app", skelCard(4))}
    ${slot("update-gbrain", skelCard(4))}
  `);

  const known = { app: null, gbrain: null, gbrainError: null };
  const drawSummary = () => {
    const slotElement = root.querySelector("#update-summary");
    if (slotElement) slotElement.innerHTML = summaryHtml(known);
  };

  await Promise.all([
    ctx.card(root.querySelector("#update-app"), {
      key: "update:app",
      label: t("update.appCardTitle", { product: productName() }),
      load: (signal) => apiFetch("/api/update", { signal }),
      render: (updateState, element) => {
        known.app = updateState;
        updateNavBadge(Boolean(updateState?.hasUpdate));
        element.innerHTML = versionCardHtml(updateState);
        element.querySelector('[data-whats-new="panel"]')?.addEventListener("click", () => void openWhatsNew());
        bindAppUpdateActions();
        drawSummary();
      },
    }),
    ctx.card(root.querySelector("#update-gbrain"), {
      key: "update:gbrain",
      label: t("update.gbrainCardTitle"),
      load: (signal) =>
        apiFetch("/api/gbrain/update", { signal }).then(
          (data) => ({ data, error: null }),
          (error) => {
            if (error.name === "AbortError") throw error;
            return { data: null, error: error.message };
          },
        ),
      render: function drawGbrain(result, element) {
        known.gbrain = result.data;
        known.gbrainError = result.error;
        element.innerHTML = gbrainCardHtml(result.data, result.error);
        bindGbrainUpdateActions(result.data?.rollbackTo);
        bindGbrainResult(result.data?.lastResult);
        drawSummary();
        if (result.data?.inProgress) followGbrainUpdate(ctx.signal, (data) => drawGbrain({ data, error: null }, element));
      },
    }),
  ]);
}
