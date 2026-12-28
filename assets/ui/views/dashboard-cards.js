// Renders the dashboard hero card (index, session save and session summary cards live in dashboard-session-cards.js).

import { esc, features, fmtUptime, productName, relativeTimeHtml } from "../core.js";
import { currentStepText, progressBarHtml } from "./flow.js";
import { icon } from "../icons.js";
import { maintenanceSentence } from "./maintenance-state.js";
import { t } from "../i18n.js";

const HERO_ICON = { ok: "shieldOk", warn: "statusWarn", stopped: "statusStopped", info: "refresh" };

/** Shows progress only while install/repair runs. The stalled step and reason are shown by the top banner. */
function flowSectionHtml(flow) {
  if (flow?.status !== "running") return "";
  return `
      <div class="health-flow">
        <div class="between"><strong>${flow.trigger === "repair" ? t("dashboardCards.repairing") : t("dashboardCards.installing")}</strong><span class="muted">${flow.pct}%</span></div>
        ${progressBarHtml(flow.pct)}
        <div class="muted">${esc(currentStepText(flow))}</div>
      </div>`;
}

/** One-line overall status card: problem item names, last check, server control icon buttons. `isKeyMissing`: fresh install without a model key, `isWaiting`: slow cards have not arrived yet. */
export function heroCardHtml({ status, health, flow, problemNames, problemRowIds = [], maintenance = null, isDatabaseOff = false, isKeyMissing = false, isWaiting = false }) {
  const problemCount = problemNames.length;
  const serverStopped = status?.serverState === "stopped";
  const serverRunning = status?.serverState === "running";
  const isRunningFlow = flow?.status === "running";
  const starting = !maintenance && problemCount === 0 && status?.serverStarting === true;
  // Right after first install (before the key) nothing is installed yet, so show it as a to-do, not an error.
  const setup = !maintenance && isKeyMissing;
  // If slow cards (index, sessions) have not arrived, do not claim everything is fine.
  const checking = !maintenance && !setup && !starting && problemCount === 0 && isWaiting;
  const off = isDatabaseOff && problemCount === 0;
  const tone = off || maintenance || starting || setup || checking ? "info" : problemCount > 0 ? (serverStopped ? "err" : "warn") : "ok";
  const headline = off ? t("database.private.offByUser") : maintenance ? t("dashboardCards.autoRunning") : setup ? t("dashboardCards.setupNeeded") : starting ? t("dashboardCards.gbrainStarting") : checking ? t("dashboardCards.checkingStatus") : problemCount > 0 ? t("dashboardCards.needsAttention", { count: problemCount }) : t("dashboardCards.allOk");
  const heroIcon = icon(HERO_ICON[off ? "stopped" : maintenance || starting || setup || checking ? "info" : problemCount > 0 ? (serverStopped ? "stopped" : "warn") : "ok"], { size: 24, className: `hero-icon${maintenance || starting || checking ? " spin" : ""}` });
  const waitTitle = t("dashboardCards.waitTitle");
  const detail = status ? `${esc(productName())} ${esc(status.dockVersion)} · gbrain ${esc(status.gbrainRef)} · PID ${status.pid ?? "-"} · ${t("dashboardCards.uptime")} ${esc(fmtUptime(status.uptimeSec))}` : "";
  const checkedText = health?.checkedAt ? t("dashboardCards.lastCheck", { time: relativeTimeHtml(health.checkedAt) }) : t("dashboardCards.notChecked");
  const repairText = health?.lastRepairAt ? ` · ${t("dashboardCards.lastRepair", { time: relativeTimeHtml(health.lastRepairAt) })}` : "";
  const subline = off ? esc(t("database.private.offByUserBody")) : maintenance ? `${esc(maintenanceSentence(maintenance))}${problemCount ? ` · ${t("dashboardCards.otherIssues", { names: problemNames.map(esc).join(" · ") })}` : ""}` : setup ? t("dashboardCards.setupHint") : starting ? t("dashboardCards.startingHint") : problemCount > 0 ? `${problemNames.map((name, index) => (problemRowIds[index] ? `<button class="link-button" type="button" data-goto-row="${esc(problemRowIds[index])}">${esc(name)}</button>` : esc(name))).join(" · ")} · ${checkedText}` : `${checkedText}${repairText}`;

  return `
    <section class="card dash-hero dash-hero-${tone}" aria-label="${t("dashboardCards.heroAria")}">
      <div class="dash-hero-main">
        <div class="dash-hero-left">
          <div class="dash-hero-icon dash-hero-icon-${tone}">${heroIcon}</div>
          <div class="dash-hero-text">
            <h2 class="dash-hero-title">${esc(headline)}</h2>
            <div class="muted dash-hero-meta" title="${detail}">${subline}</div>
          </div>
        </div>
        <div class="dash-hero-actions">
          <button class="btn btn-icon btn-sm ${problemCount ? "btn-primary" : ""}" type="button" data-health-action="repair" aria-label="${t("dashboardCards.installRepair")}" title="${maintenance ? waitTitle : t("dashboardCards.installRepair")}" ${isRunningFlow || maintenance ? "disabled" : ""}>${icon("download", { size: 16 })}</button>
          ${isDatabaseOff
            ? `<button class="btn btn-icon btn-sm btn-primary" type="button" data-row-fix="database-on" aria-label="${t("database.private.turnOn")}" title="${t("database.private.turnOn")}">${icon("play", { size: 16 })}</button>`
            : status?.isServerReachedOnly
            ? ""
            : serverRunning
            ? `<button class="btn btn-icon btn-sm" id="srv-restart" type="button" aria-label="${t("dashboardCards.restartServer")}" title="${maintenance ? waitTitle : t("dashboardCards.restartServer")}" ${maintenance ? "disabled" : ""}>${icon("restart", { size: 16 })}</button>`
            : `<button class="btn btn-icon btn-sm btn-primary" id="srv-start" type="button" aria-label="${t("dashboardCards.startServer")}" title="${maintenance ? waitTitle : t("dashboardCards.startServer")}" ${maintenance ? "disabled" : ""}>${icon("play", { size: 16 })}</button>`}
          <button class="btn btn-icon btn-sm btn-danger" id="srv-serve-stop" type="button" aria-label="${t("dashboardCards.quitProduct", { product: productName() })}" ${features.serveStop ? "" : "disabled"} title="${t("dashboardCards.quitProductTitle", { product: productName() })}">${icon("power", { size: 16 })}</button>
        </div>
      </div>
      ${health?.repairHeld ? `<div class="health-held" style="margin-top:10px;margin-bottom:0;">${esc(health.repairHeld)}</div>` : ""}
      ${maintenance ? "" : flowSectionHtml(flow)}
    </section>`;
}
