// Single place that decides the dashboard state: card rows, problem names, and whether setup is still pending.
// The hero, cards, top banner and sidebar badge all use this one result, so they never disagree.

import { t } from "../i18n.js";
import { skelCard } from "../loader.js";
import { indexCard, sessionStoreCard, sessionSummaryCard } from "./dashboard-session-cards.js";
import { maintenanceFrom, maintenanceSentence } from "./maintenance-state.js";
import { buildRows, offRow } from "./status-rows.js";

/** Install steps the user must finish after the model key. Server, AI tool connection and autostart belong to the health check, not to setup. */
const INSTALL_STEP_IDS = ["bun", "gbrain-install", "brain"];

const NO_SETUP = { pending: false, kind: null, text: "" };

function failedBannerText(flow, step) {
  const repair = flow.trigger === "repair";
  if (!step) return repair ? t("dashboardState.repairStalled") : t("dashboardState.setupStalled");
  // Show which step stopped and why, so the user knows what "resume" will retry.
  const detail = step.detail ? `: ${step.detail}` : "";
  return repair
    ? t("dashboardState.repairStalledAtStep", { label: step.label, detail })
    : t("dashboardState.setupStalledAtStep", { label: step.label, detail });
}

/**
 * Whether setup is really still pending: { pending, kind, text }. Pending only when the brain does not exist yet, an install
 * step is missing, or the install is running or stalled. Repairing an install that is already complete, or a finished
 * flow, is not pending (the hero shows that progress). A damaged brain settings file is a problem, not a missing install.
 */
export function setupState({ flow, health, status, maintenance = null } = {}) {
  if (status?.isJoinOnly || status?.keptAsIs) return NO_SETUP;
  if (status?.isRestoreNeeded) return NO_SETUP;
  if (status?.onboardingCompleted === false) {
    return { pending: true, kind: "setup", text: t("dashboardState.finishSetup") };
  }
  const items = new Map((health?.items ?? []).map((item) => [item.id, item]));
  // No health result yet: unknown.
  // A damaged settings file is not a missing install: running setup again is not the way out
  const installMissing = items.size ? INSTALL_STEP_IDS.some((id) => items.get(id)?.ok === false && !items.get(id).isConfigDamaged) : null;
  if (flow?.status === "running") {
    const isSetup = installMissing === null ? flow.trigger !== "repair" : installMissing;
    return isSetup ? { pending: true, kind: "running", text: t("dashboardState.setupRunning", { pct: flow.pct }) } : NO_SETUP;
  }
  if (flow?.status === "failed") {
    const step = flow.steps?.find((item) => item.id === flow.failedStep) ?? flow.steps?.find((item) => item.status === "failed");
    const failedId = step?.id ?? flow.failedStep;
    // A server stopped by an automatic run, or a step that is already fixed, is no longer stalled.
    if ((maintenance && failedId === "serve") || items.get(failedId)?.ok === true) return NO_SETUP;
    return { pending: true, kind: "failed", text: failedBannerText(flow, step) };
  }
  if (flow?.status === "done" || flow?.status === "partial") return NO_SETUP;
  return installMissing ? { pending: true, kind: "install", text: t("dashboardState.setupIncomplete") } : NO_SETUP;
}

/** The gbrain server row while an automatic run has it stopped: shown as waiting, not as broken. */
function maintenanceRow(row, maintenance) {
  return { ...row, health: "maintenance", state: t("dashboardState.autoRunning"), note: t("dashboardState.serverPaused"), tooltip: maintenanceSentence(maintenance), fix: null, stop: false };
}

/** Placeholder for slow reads (doc folders, sessions) that have not arrived: do not pretend to know the state. */
const WAITING_CARD = { row: null, html: skelCard(2) };

/**
 * Builds one screen state from the snapshot { health, flow, status, progressResult, extras }. `extras` holds the doc folder
 * and session reads { foldersResult, captureResult, sessionsResult }, or null if they have not arrived.
 */
export function evaluateDashboard({ health, flow, status, progressResult, extras }) {
  const progress = progressResult.ok ? progressResult.data : null;
  const maintenance = maintenanceFrom(status, progress);
  const built = buildRows(status, health);
  // The server rests while the person keeps its database off
  const serve = health?.items?.find((item) => item.id === "serve" && item.isOffByUser);
  const isDatabaseOff = !!serve;
  const core = built.core.map((row) => {
    if (row.id !== "gbrain") return row;
    if (serve) return offRow({ ...row, note: serve.detail });
    return maintenance ? maintenanceRow(row, maintenance) : row;
  });
  let cards = [WAITING_CARD, WAITING_CARD, WAITING_CARD];
  if (extras) {
    const { foldersResult, captureResult, sessionsResult } = extras;
    const capture = captureResult.ok ? captureResult.data : null;
    const sessions = sessionsResult.ok ? sessionsResult.data : null;
    const captureError = captureResult.ok ? null : captureResult.error;
    cards = [
      indexCard(foldersResult.ok ? foldersResult.data : null, progress, foldersResult.ok ? null : foldersResult.error),
      sessionStoreCard(capture, sessions, captureError),
      sessionSummaryCard(capture, progress, sessions, captureError),
    ];
  }
  const extraProblems = built.extra.filter((row) => row.health !== "running" && !row.soft).length;
  const problemRows = [...core, ...cards.map((card) => card.row)]
    .filter((row) => row && row.health !== "running" && row.health !== "maintenance" && !row.soft && !(status?.serverStarting && row.id === "gbrain"));
  const problemNames = problemRows.map((row) => row.name);
  const problemRowIds = problemRows.map((row) => row.id);
  if (extraProblems) problemNames.push(t("dashboardState.installAndConnections"));
  return { maintenance, isDatabaseOff, core, cards, extra: built.extra, extraProblems, problemNames, problemRowIds, isWaiting: !extras, setup: setupState({ flow, health, status, maintenance }) };
}
