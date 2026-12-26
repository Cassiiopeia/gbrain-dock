// State of the self update card of the Updates screen.

import type { Why } from "../core/reason-codes.ts";

export type UpdateChannel = "stable" | "beta";

export interface UpdateState {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  auto: boolean;
  channel: UpdateChannel;
  source: string | null;
  lastCheckedAt: string | null;
  status: "idle" | "checking" | "updating" | "up_to_date" | "error";
  progressPct: number;
  /** A previous version that can be restored from this screen ("" when its number is unknown); absent: none. */
  rollbackVersion?: string;
  releaseNotes: string;
  /** The new version cannot be installed from this screen (macOS): where to download it. */
  manualUrl?: string | null;
  /** Last check failure (feed unreachable, invalid feed), redacted. */
  error?: string;
  /** A self update is running: the app is about to stop and start again by itself. */
  updating?: { phase: string; message: string; target: string | null } | null;
  /** How the previous self update ended; a rolled-back update is reported here once the old version is back. */
  lastUpdate?: { outcome: "updated" | "rolled_back" | "failed"; fromVersion: string; targetVersion: string; finishedAt: string; error: string | null; errorWhy?: Why } | null;
  /** The automatic release check of serve: "auto" above is the setting that counts now (default included). */
  autoCheck?: {
    intervalHours: number;
    nextCheckAt: string | null;
    lastCheckAt: string | null;
    /** The setting comes from config.json (otherwise it is the default for this kind of run). */
    explicit: boolean;
    error: string | null;
    /** A release that is not retried for now (it failed to install), and why. */
    hold: { version: string; until: string; reason: string; why?: Why } | null;
  } | null;
}
