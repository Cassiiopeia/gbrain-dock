// What "start a separate new gbrain" would create: a brain folder and port that overlap nothing the user's gbrain uses.

import type { Ctx } from "../core/context.ts";
import { dockBrainHome } from "./dock-brain-home.ts";
import { findFreePort, isPortInUse, type PortInUse } from "../serve/ports.ts";

export interface SeparateStartPlan {
  /** Home folder of the new brain (its `.gbrain` inside); always under the state folder, never the user's own. */
  brainHome: string;
  /** Port of gbrain-dock's server: the configured one unless a server of the user's holds it or it is taken. */
  port: number;
}

/** Ports the user's own gbrain servers listen on stay theirs: gbrain-dock moves to a free one instead. */
export async function planSeparateStart(ctx: Ctx, userServerPorts: readonly number[], inUse: PortInUse = (port) => isPortInUse(port)): Promise<SeparateStartPlan> {
  const brainHome = dockBrainHome(ctx);
  const wanted = ctx.config.port;
  if (!userServerPorts.includes(wanted) && !(await inUse(wanted))) return { brainHome, port: wanted };
  const free = await findFreePort(wanted + 1, [...userServerPorts], { inUse });
  return { brainHome, port: free ?? wanted };
}
