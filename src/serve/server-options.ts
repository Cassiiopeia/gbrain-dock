// Options of the gbrain server supervisor (GbrainServer): timing, injectable dependencies and the port conflict message.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { m } from "../core/i18n.ts";
import { saidMessage } from "../core/said.ts";
import { gbrainEnv, withSavedConfig, type Ctx } from "../core/context.ts";
import { databasePassword } from "../core/database-secret.ts";
import { gbrainLlmEnv } from "../core/llm.ts";
import { getSecret } from "../core/secrets.ts";
import type { PortConflict } from "../core/contract.ts";
import type { BrainHolder } from "./brain-holder.ts";
import { errorMessage } from "../core/errors.ts";
import type { PortAssignDeps } from "./port-assign.ts";
import type { PortInUse } from "./ports.ts";
import type { HealthProbe } from "./probes.ts";
import type { ProcessOps } from "./proc.ts";
import type { RedactedLog } from "./runtime.ts";
import { withBunOnPath, type SpawnFn } from "./spawn.ts";

export function portConflictMessage(conflict: PortConflict): string {
  const holder = conflict.holder === "gbrain" ? `another gbrain server${conflict.holderVersion ? ` (${conflict.holderVersion})` : ""} that gbrain-dock did not start` : "another program";
  return `port ${conflict.port} is already in use by ${holder}; gbrain-dock leaves it running. Move this gbrain-dock to a free port${conflict.suggestedPort ? ` (${conflict.suggestedPort} is free)` : ""}: ${conflict.fix} or the web UI settings, then restart gbrain-dock`;
}

/** The port conflict as a screen says it (the dashboard's own words for it); the English above stays for the log. */
export function portConflictSaid(conflict: PortConflict): string {
  const holder = conflict.holder === "gbrain" ? `${m("engine-mappers.01")}${conflict.holderVersion ? ` (${conflict.holderVersion})` : ""}` : m("engine-mappers.02");
  const free = conflict.suggestedPort ? `${m("engine-mappers.03")}${conflict.suggestedPort}` : m("engine-mappers.04");
  return `${m("engine-mappers.06", { port: conflict.port, holder, free })} (${conflict.fix})`;
}

export { saidMessage };
export { AddressGate } from "./database-address-check.ts";

/** Why the gbrain server is not running, as a screen says it. */
export const startSaid = (key: string, vars?: Record<string, unknown>): string => m(`shown.server.${key}`, vars);

export interface ServerTiming {
  /** How long a fresh server may take to answer /health. */
  startTimeoutMs: number;
  healthIntervalMs: number;
  /** Consecutive failed health probes of a running server before it is restarted. */
  failThreshold: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  /** A server healthy this long resets the backoff. */
  stableMs: number;
  /** After gbrain-dock ran a server, how long a busy port is rechecked (it may still be closing) before it counts as a conflict. */
  portRecheckMs: number;
}

export const DEFAULT_TIMING: ServerTiming = {
  startTimeoutMs: 90_000,
  healthIntervalMs: 5_000,
  failThreshold: 3,
  backoffBaseMs: 1_000,
  backoffMaxMs: 60_000,
  stableMs: 60_000,
  portRecheckMs: 5_000,
};

export interface ServerDeps {
  proc?: ProcessOps;
  spawn?: SpawnFn;
  health?: (port: number) => Promise<HealthProbe>;
  locate?: () => { bun: string; cli: string } | null;
  apiKey?: () => Promise<string | null>;
  /** TCP check of the gbrain port (also catches holders that do not speak HTTP). */
  portInUse?: PortInUse;
  /** Free port to suggest on a conflict. */
  freePort?: (start: number, avoid: number[]) => Promise<number | null>;
  /** Moves the gbrain port off a taken one (saves it and rewires harnesses); the new port, or null to report the conflict. */
  relocate?: (conflict: PortConflict) => Promise<number | null>;
  /** Who has the brain database open (default: gbrain's lock file); ownPids are gbrain-dock's own server processes. Tests pass a stub. */
  brainHolder?: (ownPids: number[]) => BrainHolder | null | Promise<BrainHolder | null>;
  /** Why the server must not start now (null: it may start). A held server stays stopped, so nothing touches the brain. */
  /** A string: held on purpose. An Error: something is broken, and the screen shows it. */
  startHold?: () => string | Error | null;
  /** Harness context for the rewiring after a move (tests pass a stub). */
  harnessCtx?: PortAssignDeps["harnessCtx"];
  log?: RedactedLog;
  timing?: Partial<ServerTiming>;
}

/** The /admin bootstrap token from config.gbrain.adminTokenFile; a missing or malformed file starts gbrain without one. */
export function readAdminToken(file: string | null): { token: string | null; error: string | null } {
  if (!file) return { token: null, error: null };
  let text: string;
  try {
    text = readFileSync(file, "utf8").trim();
  } catch (e) {
    // Reported in the log; gbrain runs without the /admin login rather than not at all.
    return { token: null, error: `admin token file ${file} is unreadable: ${errorMessage(e)}` };
  }
  if (!/^[A-Za-z0-9_-]{32,}$/.test(text)) return { token: null, error: `admin token file ${file} does not hold a token of 32+ characters [A-Za-z0-9_-]` };
  return { token: text, error: null };
}

/** What `gbrain serve` is started with; the admin token file's problem, if any, goes to the log. */
export function serveCommand(ctx: Ctx, port: number, where: { bun: string; cli: string }, key: string | null, log: RedactedLog) {
  const saved = withSavedConfig(ctx);
  const admin = readAdminToken(saved.config.gbrain.adminTokenFile);
  if (admin.error) log.write("gbrain-dock", admin.error);
  // Without a token of the user, one that lives as long as this server: it is only for reading how many saves wait
  const adminToken = admin.token ?? randomBytes(32).toString("hex");
  log.setKnownSecrets([key, adminToken, databasePassword(saved)]);
  log.rotateIfLarge();
  const extra: Record<string, string> = {};
  Object.assign(extra, gbrainLlmEnv(saved.config, key));
  extra.GBRAIN_ADMIN_BOOTSTRAP_TOKEN = adminToken;
  const env = withBunOnPath(gbrainEnv(saved, extra), where.bun);
  return { saved, env, adminToken, cmd: [where.bun, where.cli, "serve", "--http", "--port", String(port), "--bind", ctx.config.bind, "--suppress-bootstrap-token"] };
}

/** The stored LLM API key; none readable starts gbrain without a provider key (gbrain reports the missing key itself). */
export async function readStoredApiKey(ctx: Ctx): Promise<string | null> {
  try {
    return await getSecret(ctx, "api-key");
  } catch {
    // An unreadable secret store is the same as no key.
    return null;
  }
}
