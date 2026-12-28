// Status dashboard view: health card, discover prompt, activity and log preview.

import { mountBrainRepair } from "./brain-repair.js";
import { mountWhatsNewCard } from "./whats-new.js";
import { bindRunNowCard, runNowCardHtml } from "./dashboard-run.js";
import { apiFetch, closeModal, esc, features, navigateTo, openModal, productName, renderCurrentView, runAction, showToast, updateTopStatus, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { skelCard, slot } from "../loader.js";
import { mountActivity } from "./dashboard-activity.js";
import { renderWindowNotice } from "./dashboard-window-notice.js";
import { mountKeptDashboard } from "./dashboard-kept.js";
import { mountExistingGbrainNotice } from "./existing-gbrain-notice.js";
import { mountLegacyNotice } from "./legacy-notice.js";
import { mountWriterOwnerNotice } from "./writer-owner-notice.js";
import { mountWaitingSavesNotice } from "./waiting-saves-notice.js";
import { mountDiscoverPrompt } from "./folders-discover.js";
import { healthCardHtml, mountHealthCard } from "./health.js";
import { logPreviewHtml, mountLogPreview } from "./log-preview.js";
import { renderPerformance } from "./performance.js";

const SERVER_ACTION_LABEL = { start: t("dashboard.actionStart"), restart: t("dashboard.actionRestart") };

function bindServerActions() {
  for (const [id, action] of [
    ["srv-start", "start"],
    ["srv-restart", "restart"],
  ]) {
    const button = document.getElementById(id);
    if (!button || button.dataset.bound) continue;
    button.dataset.bound = "1";
    button.addEventListener("click", () =>
      withBusy(button, () =>
        runAction("/api/server/control", {
          body: JSON.stringify({ action }),
          successMessage: t("dashboard.serverActionDone", { action: SERVER_ACTION_LABEL[action] ?? action }),
        }),
      ),
    );
  }
  const stopButton = document.getElementById("srv-serve-stop");
  if (stopButton && !stopButton.dataset.bound) {
    stopButton.dataset.bound = "1";
    stopButton.addEventListener("click", confirmServeStop);
  }
}

function confirmServeStop() {
  openModal({
    title: t("dashboard.quitTitle", { product: productName() }),
    bodyHtml: `<p>${esc(t("dashboard.quitBody", { product: productName() }))}</p>`,
    footerButtons: [
      { label: t("dashboard.cancel"), onClick: closeModal },
      { label: t("dashboard.quit"), cls: "btn-danger", onClick: stopServe },
    ],
  });
}

async function stopServe() {
  closeModal();
  try {
    await apiFetch("/api/serve/stop", { method: "POST", body: "{}" });
  } catch (error) {
    showToast(error.message, "err");
    return;
  }
  if (features.mode !== "engine") {
    showToast(t("dashboard.quitToastMock", { product: productName() }));
    await renderCurrentView();
    return;
  }
  const pill = document.getElementById("server-pill");
  if (pill) {
    pill.className = "pill pill-muted";
    pill.textContent = t("dashboard.stoppedPill");
  }
  document.getElementById("content").innerHTML = `
    <div class="card">
      <div class="card-title">${esc(t("dashboard.quitDoneTitle", { product: productName() }))}</div>
      <p>${esc(t("dashboard.quitDoneBody", { product: productName() }))}</p>
    </div>`;
}

function alertCardHtml(alert) {
  if (!alert) return "";
  return `
    <div class="card"${alert.isNotice ? "" : ' style="border-color:var(--err);"'}>
      <div class="card-header">
        <span class="card-title">${esc(alert.title)}</span>
        ${alert.isNotice ? "" : `<span class="pill pill-err">${esc(t("dashboard.actionNeeded"))}</span>`}
      </div>
      <div>${esc(alert.detail)}</div>
      ${alert.action ? `<button class="btn btn-sm btn-primary" type="button" data-alert-action="${esc(alert.action.id)}" style="margin-top:8px;">${esc(alert.action.label)}</button>` : ""}
      ${alert.view ? `<button class="btn btn-sm" type="button" data-alert-view="${esc(alert.view)}" style="margin-top:8px;">${esc(t("dashboard.openSettings"))}</button>` : ""}${alert.command && !alert.view ? `<div class="muted mono" style="margin-top:6px;">${esc(alert.command)}</div>` : ""}
    </div>`;
}

function showAlert(slotElement, alert, redraw) {
  if (!slotElement) return;
  slotElement.innerHTML = alertCardHtml(alert);
  slotElement.querySelector("[data-alert-action]")?.addEventListener("click", (event) => {
    const button = event.currentTarget;
    void withBusy(button, () => runAction("/api/database-address/use-folder", { successMessage: button.textContent })).then(redraw);
  });
  slotElement.querySelector("[data-alert-view]")?.addEventListener("click", (event) => void navigateTo(event.currentTarget.dataset.alertView));
}

/** A team member without a local store: the cards about this PC's store would only report things nobody asked for. */
function joinOnlyHtml() {
  return `
    <div class="card">
      <div class="card-header"><span class="card-title">${esc(t("dashboard.teamOnlyTitle"))}</span></div>
      <p>${esc(t("dashboard.teamOnlyBody"))}</p>
      <div class="row"><a class="btn btn-primary" href="#brains">${esc(t("dashboard.teamOnlySearch"))}</a><a class="btn" href="#guide">${esc(t("brains.setUpLocal"))}</a></div>
    </div>`;
}

/** Which dashboard the last status asked for; null until one answered. */
let lastKind = null;

function dashboardKind(status) {
  if (status.keptAsIs) return status.keptAsIs.problem ? `kept-${status.keptAsIs.problem}` : "kept";
  return status.isJoinOnly ? "join" : "normal";
}

/** The status says which dashboard this is. Only a PC last seen as a normal one is drawn before the answer. */
async function readKind(ctx) {
  const reading = apiFetch("/api/status").catch(() => null);
  if (lastKind === "normal") {
    void reading.then((status) => {
      if (!status || ctx.signal.aborted || dashboardKind(status) === "normal") return;
      lastKind = dashboardKind(status);
      void renderCurrentView();
    });
    return { kind: lastKind, status: null };
  }
  // Not the previous screen: a frozen engine must not leave it up
  ctx.frame(skelCard(3));
  const status = await reading;
  if (status) lastKind = dashboardKind(status);
  return { kind: lastKind ?? "normal", status };
}

export async function renderDashboard(root, ctx) {
  const { kind, status } = await readKind(ctx);
  if (ctx.signal.aborted) return;
  // A refresh keeps the frame only while the dashboard is still of the same kind
  if (root.dataset.kind !== kind) root.dataset.view = "";
  root.dataset.kind = kind;
  if (kind !== "normal") {
    updateTopStatus(status);
    if (kind === "join") ctx.frame(joinOnlyHtml());
    else {
      // A status that did not answer keeps what was last seen: the kind carries the problem
      mountKeptDashboard(ctx, root, status?.keptAsIs ?? { problem: kind.split("-")[1] ?? null });
      if (status) showAlert(root.querySelector("#kept-alert"), status.alert);
    }
    return;
  }
  ctx.frame(`
    ${slot("dash-alert", "")}
    <div id="dash-brain-repair"></div>
    <div id="dash-whats-new"></div>
    <div id="dash-window-notice"></div>
    <div id="dash-existing-gbrain-notice"></div>
    <div id="dash-legacy-notice"></div>
    <div id="dash-writer-notice"></div>
    <div id="dash-waiting-saves"></div>
    <div id="dash-onboarding"></div>
    <div id="dash-discover"></div>
    ${healthCardHtml()}
    ${slot("dash-activity", "")}
    ${runNowCardHtml()}
    ${slot("dash-performance", skelCard(3))}
    ${logPreviewHtml()}
  `);

  void mountBrainRepair(root.querySelector("#dash-brain-repair"), ctx.signal);
  mountWhatsNewCard(root.querySelector("#dash-whats-new"));
  void mountExistingGbrainNotice(root.querySelector("#dash-existing-gbrain-notice"), ctx.signal);
  void mountLegacyNotice(root.querySelector("#dash-legacy-notice"), ctx.signal);
  void mountWriterOwnerNotice(root.querySelector("#dash-writer-notice"), ctx.signal);
  void mountWaitingSavesNotice(root.querySelector("#dash-waiting-saves"), ctx.signal);
  void mountDiscoverPrompt(root.querySelector("#dash-discover"), ctx.signal);
  void mountLogPreview(root.querySelector("#log-preview"), ctx.signal);
  mountActivity(root.querySelector("#dash-activity"), ctx.signal);
  bindRunNowCard(root);
  void ctx.card(root.querySelector("#dash-performance"), {
    key: "performance",
    label: t("performance.title"),
    load: () => ctx.fetch("/api/metrics"),
    render: renderPerformance,
  });
  // Top refresh and post-action redraws (ctx.refresh) run a live check instead of using the stored result.
  await mountHealthCard(ctx.signal, {
    check: ctx.refresh,
    onStatus: (status) => {
      showAlert(root.querySelector("#dash-alert"), status.alert, ctx.refresh);
      renderWindowNotice(root.querySelector("#dash-window-notice"), status.windowNotice);
    },
    onRendered: () => bindServerActions(),
  });
}
