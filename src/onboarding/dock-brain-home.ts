// The home folder of a brain gbrain-dock made itself (a copy of the user's brain, or a new separate one): <stateDir>/brain-home, its `.gbrain` inside.

import { join, resolve, sep } from "node:path";
import type { Ctx } from "../core/context.ts";

const DOCK_BRAIN_HOME_FOLDER_NAME = "brain-home";

export const dockBrainHome = (ctx: Pick<Ctx, "stateDir">): string => join(ctx.stateDir, DOCK_BRAIN_HOME_FOLDER_NAME);

/**
 * paths.gbrainHome is Dock's only inside its own brain-home, the one place Dock points it to. Anywhere else a
 * person set it, at their own brain.
 */
export function customBrainHome(ctx: Pick<Ctx, "stateDir" | "config">): "dock" | "person" | null {
  const home = ctx.config.paths.gbrainHome;
  if (!home) return null;
  const own = resolve(dockBrainHome(ctx));
  return resolve(home) === own || resolve(home).startsWith(own + sep) ? "dock" : "person";
}
