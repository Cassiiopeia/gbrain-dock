// Double-click of an gbrain-dock.exe that is older than the latest release: ask once whether to install the latest release
// into the install folder first (the launch then goes on from that copy). "Later" is remembered per version for a day
// in <stateDir>\launch-update.json. A feed that is unreachable within a few seconds, an isolated run, a checkout run
// and a running supervisor (it updates itself) all skip the question silently.
// GBRAIN_DOCK_DIALOG_ANSWER=yes|no answers the question without a window (for test runs).

import { basename, join, resolve } from "node:path";
import type { Ctx } from "./context.ts";
import { errorMessage } from "./errors.ts";
import { readJsonObject, writeJsonAtomic } from "./fsutil.ts";
import { compareSemver } from "./semver.ts";
import { askUpdateNow } from "./update-prompt-dialog.ts";
import { applyUpdate, installLayout, planUpdate, readMarker, type UpdateOptions } from "./update.ts";
import { indicatorText, showUpdateIndicator } from "../serve/update-indicator.ts";
import { clearUpdatingFlag, writeUpdatingFlag } from "../serve/update-job.ts";

const FEED_TIMEOUT_MS = 3000;
const LATER_MS = 24 * 60 * 60 * 1000;

export interface LaunchUpdateOutcome {
  /** installed: the latest release is in the install folder; declined: the person chose later; skipped: no question was asked; failed: the install failed. */
  action: "installed" | "declined" | "skipped" | "failed";
  version: string | null;
  note: string | null;
}

export interface LaunchUpdateDeps {
  platform?: string;
  execPath?: string;
  version?: string;
  /** Shows the question; true for "update now" (default: the Windows dialog, or GBRAIN_DOCK_DIALOG_ANSWER). */
  ask?: (version: string, running: string) => boolean;
  update?: UpdateOptions;
}

function askPerson(ctx: Ctx, version: string, running: string): boolean {
  const forced = ctx.env.GBRAIN_DOCK_DIALOG_ANSWER;
  if (forced === "yes" || forced === "no") return forced === "yes";
  return askUpdateNow(version, running);
}

const laterPath = (ctx: Ctx) => join(ctx.stateDir, "launch-update.json");

function isPostponed(ctx: Ctx, version: string): boolean {
  const stored = readJsonObject(laterPath(ctx));
  if (stored.state !== "ok" || stored.value.version !== version || typeof stored.value.until !== "string") return false;
  return Date.parse(stored.value.until) > ctx.now().getTime();
}

export async function offerLatestOnLaunch(ctx: Ctx, deps: LaunchUpdateDeps = {}): Promise<LaunchUpdateOutcome> {
  const skipped = (note: string): LaunchUpdateOutcome => ({ action: "skipped", version: null, note });
  if ((deps.platform ?? process.platform) !== "win32") return skipped("not windows");
  if (ctx.isolated) return skipped("isolated run");
  const running = resolve(deps.execPath ?? process.execPath);
  if (/^bun(\.exe)?$/i.test(basename(running))) return skipped("run from a checkout");
  const runningVersion = deps.version ?? (await import("../version.ts")).VERSION;
  const layout = installLayout(ctx);
  if (running.toLowerCase() === layout.exe.toLowerCase()) return skipped("already the installed copy");
  try {
    const options = { ...deps.update, currentVersion: runningVersion, timeoutMs: FEED_TIMEOUT_MS };
    const plan = await planUpdate(ctx, options);
    if (plan.action !== "update" || !plan.latest) return skipped("running exe is up to date");
    if (plan.queue.state !== "none") return skipped("gbrain-dock is running; it updates itself");
    const latest = plan.latest.version;
    const marker = readMarker(layout);
    if (marker && compareSemver(latest, marker.version) <= 0) return skipped("installed copy is up to date");
    if (isPostponed(ctx, latest)) return skipped("postponed");
    const yes = (deps.ask ?? ((version, from) => askPerson(ctx, version, from)))(latest, runningVersion);
    if (!yes) {
      writeJsonAtomic(laterPath(ctx), { version: latest, until: new Date(ctx.now().getTime() + LATER_MS).toISOString() });
      return { action: "declined", version: latest, note: null };
    }
    writeUpdatingFlag(ctx, { phase: "downloading", message: indicatorText(), target: latest, startedAt: ctx.now().toISOString() });
    showUpdateIndicator(ctx, indicatorText());
    try {
      const update = await applyUpdate(ctx, { ...options, timeoutMs: undefined, by: "gbrain-dock launch" });
      return { action: update.applied ? "installed" : "failed", version: latest, note: null };
    } finally {
      clearUpdatingFlag(ctx);
    }
  } catch (e) {
    // Offline, a bad feed or a busy install folder: the launch goes on as it always did.
    return { action: "failed", version: null, note: errorMessage(e) };
  }
}

