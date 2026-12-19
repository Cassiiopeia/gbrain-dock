// The home folder of a brain gbrain-dock made itself (a copy of the user's brain, or a new separate one): <stateDir>/brain-home, its `.gbrain` inside.

import { join } from "node:path";
import type { Ctx } from "../core/context.ts";

const DOCK_BRAIN_HOME_FOLDER_NAME = "brain-home";

export const dockBrainHome = (ctx: Pick<Ctx, "stateDir">): string => join(ctx.stateDir, DOCK_BRAIN_HOME_FOLDER_NAME);
