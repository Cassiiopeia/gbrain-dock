// A gbrain server the user started holds this brain: use it when it sits on gbrain-dock's own port, otherwise do not start
// a second server on the same data (a second one only ever reaches "brain cannot be opened"). Nothing is stopped or moved.

import { DockError, type ExternalServer } from "../core/contract.ts";
import { m } from "../core/i18n.ts";
import type { BrainHolder } from "./brain-holder.ts";
import type { HealthProbe } from "./probes.ts";

export type ExternalDecision =
  | { action: "spawn" }
  /** The holder listens on gbrain-dock's port (or did not say): confirm it answers /health there, then use it. */
  | { action: "adopt"; external: ExternalServer }
  | { action: "block"; external: ExternalServer; message: string };

/** Holder of the brain > what gbrain-dock does about it; pids of gbrain-dock's own children never count as another server. */
export function decideExternalServer(holder: BrainHolder | null, ownPids: number[], ownPort: number): ExternalDecision {
  // Only a running HTTP server is a second server; a one-off command or an AI tool's stdio session ends by itself and the
  // gbrain server started here waits for the brain in its status-only mode.
  if (!holder || !holder.isHttp || ownPids.includes(holder.pid)) return { action: "spawn" };
  if (holder.port === null || holder.port === ownPort) return { action: "adopt", external: { pid: holder.pid, port: ownPort, mode: "adopted", fix: null } };
  const fix = `gbrain-dock config --set port=${holder.port} --apply`;
  const external: ExternalServer = { pid: holder.pid, port: holder.port, mode: "blocked", fix };
  return { action: "block", external, message: externalServerMessage(external) };
}

/** One sentence for the log, the status and the dashboard: who holds the brain, that nothing was started, how to go on. */
export function externalServerMessage(external: ExternalServer): string {
  const where = external.port ? `port ${external.port}` : "an unknown port";
  const goOn = external.fix ? `to use it, run ${external.fix}; or stop it and restart gbrain-dock` : "stop it and restart gbrain-dock";
  return `a gbrain server you started (pid ${external.pid}, ${where}) already holds this brain; gbrain-dock does not start a second server on the same data and leaves it running: ${goOn}`;
}

export type ExternalOutcome =
  | { action: "spawn" }
  | { action: "adopt"; external: ExternalServer; version: string | null }
  | { action: "block"; external: ExternalServer; message: string };

/** The same sentence as a screen says it; the English one above stays for the log. */
export function externalServerSaid(external: ExternalServer): string {
  const where = external.port ? m("engine-mappers.external-port", { port: external.port }) : m("engine-mappers.external-port-unknown");
  const sentence = m("engine-mappers.external-blocked-detail", { pid: external.pid, where });
  return external.fix ? `${sentence} (${external.fix})` : sentence;
}

/** decideExternalServer, plus the check that an adopted server really answers /health on gbrain-dock's port. */
export async function checkExternalServer(args: { holder: BrainHolder | null; ownPids: number[]; port: number; health: () => Promise<HealthProbe> }): Promise<ExternalOutcome> {
  const decision = decideExternalServer(args.holder, args.ownPids, args.port);
  if (decision.action !== "adopt") return decision;
  const probe = await args.health();
  if (probe.ok) return { action: "adopt", external: decision.external, version: probe.version };
  // It holds the brain but does not answer where gbrain-dock looks: report it like a server on another port.
  const external: ExternalServer = { ...decision.external, port: null, mode: "blocked" };
  return { action: "block", external, message: externalServerMessage(external) };
}

/** Maintenance needs the brain to itself, and gbrain-dock never stops a server it did not start. */
export function maintenanceRefusal(external: ExternalServer): DockError {
  const refusal = new DockError("brain_held_by_user_server", `${externalServerMessage(external)}; maintenance needs the brain to itself`, `stop that gbrain server (pid ${external.pid}), then run the job again`);
  return Object.assign(refusal, { said: () => `${externalServerSaid(external)} ${m("shown.server.maintenanceNeedsBrain")}` });
}
