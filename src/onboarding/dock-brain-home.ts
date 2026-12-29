// The home folder of a brain gbrain-dock made itself (a copy of the user's brain, or a new separate one): <stateDir>/brain-home, its `.gbrain` inside.

import { basename, dirname, join, resolve, sep } from "node:path";
import type { Ctx } from "../core/context.ts";
import { isSameFile } from "../core/same-file.ts";

const DOCK_BRAIN_HOME_FOLDER_NAME = "brain-home";

export const dockBrainHome = (ctx: Pick<Ctx, "stateDir">): string => join(ctx.stateDir, DOCK_BRAIN_HOME_FOLDER_NAME);

/**
 * Whether `home` is Dock's own brain-home. The settings keep it as it was spelled when the brain was made, and Dock may be
 * started later through a link, so the folder it lies in is compared, not its spelling. A link in the place of brain-home
 * itself is not followed: it may lead to a person's own brain.
 */
export const isDockBrainHome = (ctx: Pick<Ctx, "stateDir">, home: string): boolean =>
  basename(resolve(home)).toLowerCase() === DOCK_BRAIN_HOME_FOLDER_NAME && isSameFile(dirname(resolve(home)), resolve(ctx.stateDir));

/**
 * paths.gbrainHome is Dock's only inside its own brain-home, the one place Dock points it to. Anywhere else a
 * person set it, at their own brain.
 */
export function customBrainHome(ctx: Pick<Ctx, "stateDir" | "config">): "dock" | "person" | null {
  const home = ctx.config.paths.gbrainHome;
  if (!home) return null;
  return isDockBrainHome(ctx, home) || resolve(home).startsWith(resolve(dockBrainHome(ctx)) + sep) ? "dock" : "person";
}
