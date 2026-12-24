// /api/highlights of the UI server: which feature card to show now, and which ones were answered.
// Anything that cannot be read means no card: a card is never worth a wrong claim or an error.
import { HIGHLIGHT_IDS, isHighlightId, nextHighlight, type HighlightId } from "../core/highlights.ts";
import type { EngineAdapter } from "./types.ts";

const BUSY_PHASES = new Set(["moving", "movingBack", "recovering", "backingUp", "restoring", "failed"]);

/** A first setup, or the question about the person's own gbrain: everything here is new to them. */
async function isNewToThePerson(api: EngineAdapter, onboardingCompleted: boolean): Promise<boolean> {
  if (!onboardingCompleted) return true;
  const existing = await api.getExistingGbrain();
  return existing.isFound && existing.choice === null;
}

async function cardToShow(api: EngineAdapter, platform: NodeJS.Platform): Promise<HighlightId | null> {
  const [status, settings] = await Promise.all([api.getStatus(), api.getFeatureSettings()]);
  const answered = settings.answeredHighlights ?? [];
  if (HIGHLIGHT_IDS.every((id) => answered.includes(id))) return null;
  // A new installation gets the setup, never these cards afterwards
  if (await isNewToThePerson(api, status.onboardingCompleted)) {
    await api.saveFeatureSettings({ choices: {}, seen: settings.seen, answeredHighlights: [...HIGHLIGHT_IDS] });
    return null;
  }
  // Something needs the person's attention first
  const isTroubled = status.serverState !== "running" || !!status.alert || !!status.isRestoreNeeded || status.components.some((component) => component.health === "error");
  if (isTroubled || status.keptAsIs) return null;
  const [capture, database, backups] = await Promise.all([api.getCapture({ worklogs: false }), api.getDatabase(), api.getBackups()]);
  if (BUSY_PHASES.has(database.run.phase) || BUSY_PHASES.has(backups.run.phase) || database.isInterrupted) return null;
  return nextHighlight(
    {
      isSavingOff: capture.sessions && !capture.autoSave.isOn && capture.autoSave.tools.length > 0,
      hasBackup: backups.backups.length > 0,
      isOnBuiltInDatabase: database.engine === "pglite",
      canMoveDatabase: database.isSupported && platform === "darwin",
    },
    answered,
  );
}

export async function highlightRoute(api: EngineAdapter, method: string, pathname: string, readBody: <T>() => Promise<T>, platform: NodeJS.Platform = process.platform): Promise<{ data: unknown } | undefined> {
  if (pathname !== "/api/highlights") return undefined;
  // Any read that fails leaves the screen without a card
  if (method === "GET") return { data: { next: await cardToShow(api, platform).catch(() => null) } };
  if (method !== "POST") return undefined;
  const { id } = await readBody<{ id?: unknown }>();
  if (!isHighlightId(id)) throw new Error("unknown highlight");
  const settings = await api.getFeatureSettings();
  await api.saveFeatureSettings({ choices: {}, seen: settings.seen, answeredHighlights: [...new Set([...(settings.answeredHighlights ?? []), id])] });
  return { data: { next: null } };
}
