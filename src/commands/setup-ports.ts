// The port part of `gbrain-dock setup`: a configured port another program holds is moved to a free one
// (saved to config.json, gbrain-dock's harness connections rewired) when setup runs outside the supervisor.

import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import { isTakenByOther, movePort, type PortAssignDeps, type PortName } from "../serve/port-assign.ts";
import { probeHealth, type FetchLike } from "../serve/probes.ts";
import type { SetupStep } from "./setup.ts";

export interface SetupPortDeps {
  fetch?: FetchLike;
  /** Port checks and harness rewiring for the automatic port move (tests pass stubs). */
  ports?: PortAssignDeps;
}

const PORT_LABEL: Record<PortName, string> = { port: "gbrain port", uiPort: "web UI port" };

/**
 * Ports another program holds, noted on the config step. A gbrain answering on the gbrain port may hold this brain:
 * that case stays with the brain steps, which report it.
 */
export async function planPorts(ctx: Ctx, deps: SetupPortDeps, step: SetupStep, file: string): Promise<PortName[]> {
  const taken: PortName[] = [];
  if ((await isTakenByOther(ctx, ctx.config.port, deps.ports)) && !(await probeHealth(ctx.config.port, { fetch: deps.fetch, host: ctx.config.bind })).answered) taken.push("port");
  if (await isTakenByOther(ctx, ctx.config.uiPort, deps.ports)) taken.push("uiPort");
  if (!taken.length) return taken;
  const moves = taken.map((name) => `${PORT_LABEL[name]} ${ctx.config[name]} is used by another program: move to a free port`).join(", ");
  step.detail = step.kind === "none" ? `${file}: ${moves}` : `${step.detail}, ${moves}`;
  step.kind = "write";
  return taken;
}

/** Moves each taken port; a port with no free replacement fails the config step with the manual fix. */
export async function applyPorts(ctx: Ctx, deps: SetupPortDeps, step: SetupStep, taken: PortName[]): Promise<void> {
  for (const name of taken) {
    const from = ctx.config[name];
    try {
      const moved = await movePort(ctx, name, deps.ports);
      if (moved) {
        const rewired = moved.rewired.length ? `, ${moved.rewired.length} harness connection(s) rewired` : "";
        step.detail += `; ${PORT_LABEL[name]} ${from} -> ${moved.change.to} (${from} is used by another program${rewired})`;
      } else {
        step.outcome = "failed";
        step.error = `${PORT_LABEL[name]} ${from} is used by another program and no free port was found; gbrain-dock config --set ${name}=<free port> --apply`;
      }
    } catch (e) {
      // Reported in the config step; the remaining steps still run.
      step.outcome = "failed";
      step.error = errorMessage(e);
    }
  }
  if (taken.length && step.outcome !== "failed") step.outcome = "done";
}
