// setup --apply --silent, for software distribution: installs what is missing, asks nothing, fails with a reason
// in the JSON result, and never takes over a gbrain that gbrain-dock did not install.

import { inspectBrain } from "../core/brain.ts";
import { DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { findGbrainCli } from "../core/gbrain.ts";
import { isGbrainInstalledByDock } from "../core/gbrain-install-record.ts";
import { customBrainHome } from "../onboarding/dock-brain-home.ts";
import type { SetupStep } from "./setup-install.ts";

export function assertSilentTarget(ctx: Ctx): void {
  if (!ctx.apply) throw new DockError("bad_arguments", "--silent needs --apply", "gbrain-dock setup --apply --silent");
  if (isGbrainInstalledByDock(ctx) || customBrainHome(ctx) === "dock") return;
  if (findGbrainCli(ctx) || inspectBrain(ctx).configFile.state !== "missing") {
    throw new DockError("existing_gbrain", "this PC already has a gbrain that gbrain-dock did not install; nothing was changed", "open gbrain-dock and choose what to do with it");
  }
}

// A deployment tool reads the exit code: a failed step fails the whole silent run
export function silentChecked(result: CommandResult, isSilent: boolean): CommandResult {
  if (!isSilent || result.code !== "partial") return result;
  const failed = (result.data as { steps: SetupStep[] }).steps.filter((step) => step.outcome === "failed");
  const message = failed.map((step) => `${step.id}: ${step.error ?? step.detail}`).join("; ");
  return { ...result, ok: false, code: "silent_install_failed", error: { code: "silent_install_failed", message } };
}
