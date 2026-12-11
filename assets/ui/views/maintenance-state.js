// Shared detection and wording for the state where scheduled maintenance (indexing, summaries) has paused the gbrain server, so every view describes it the same way.

import { apiFetch, fmtUptime } from "../core.js";
import { t } from "../i18n.js";

/**
 * Returns { stage, elapsedText } while maintenance is running and the server is down, otherwise null.
 * The summary stage runs with the server up, so a running server is not treated as maintenance.
 */
export function maintenanceFrom(status, progress) {
  if (!progress?.isRunning || status?.serverState === "running") return null;
  const active = progress.stages?.find((stage) => stage.state === "running");
  const startedAt = progress.run?.startedAt ? Date.parse(progress.run.startedAt) : NaN;
  const seconds = Number.isFinite(startedAt) ? Math.max(0, Math.round((Date.now() - startedAt) / 1000)) : 0;
  return {
    stage: active ? (active.detail ? `${active.label} ${active.detail}` : active.label) : t("maintenanceState.preparing"),
    elapsedText: seconds ? fmtUptime(seconds) : t("maintenanceState.justStarted"),
  };
}

/** Reads the state fresh from outside a view (initial setup screen). Returns null when it cannot be read. */
export async function readMaintenance(signal) {
  try {
    const [status, progress] = await Promise.all([apiFetch("/api/status", { signal }), apiFetch("/api/maintenance/progress", { signal })]);
    return maintenanceFrom(status, progress);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    // Without the maintenance state the view is shown as usual.
    return null;
  }
}

export function maintenanceSentence(info) {
  return t("maintenanceState.sentence", { stage: info.stage, elapsed: info.elapsedText });
}
