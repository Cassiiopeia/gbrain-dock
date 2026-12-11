// Types, timing defaults and injectable dependencies of the Ollama supervisor.

import type { OllamaStatus } from "../core/contract.ts";
import type { FetchLike } from "./probes.ts";
import type { ProcessOps } from "./proc.ts";
import type { RedactedLog } from "./runtime.ts";
import type { SpawnFn } from "./spawn.ts";
import type { PortInUse } from "./ports.ts";

export type OllamaState = OllamaStatus["state"];

export interface OllamaSnapshot {
  state: OllamaState;
  pid: number | null;
  lastError: string | null;
  /** Stopped on purpose (the UI's stop button): the health watch leaves it stopped until the next start. */
  userStopped: boolean;
}

export interface OllamaTiming {
  /** How long a fresh `ollama serve` may take to answer /api/version. */
  startTimeoutMs: number;
  healthIntervalMs: number;
  /** Consecutive failed probes of a running Ollama before it is restarted. */
  failThreshold: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  /** An Ollama healthy this long resets the backoff. */
  stableMs: number;
  /** Timeout of each HTTP probe. */
  probeTimeoutMs: number;
}

export const DEFAULT_OLLAMA_TIMING: OllamaTiming = {
  startTimeoutMs: 60_000,
  healthIntervalMs: 5_000,
  failThreshold: 3,
  backoffBaseMs: 1_000,
  backoffMaxMs: 60_000,
  stableMs: 60_000,
  probeTimeoutMs: 2_000,
};

export interface OllamaDeps {
  /** TCP check of the Ollama port (finds a non-Ollama holder). */
  portInUse?: PortInUse;
  /** Free port to move gbrain-dock's own Ollama to. */
  freePort?: (start: number, avoid: number[]) => Promise<number | null>;
  proc?: ProcessOps;
  spawn?: SpawnFn;
  fetch?: FetchLike;
  /** Path of ollama.exe, or null when it is not installed. */
  locate?: () => string | null;
  log?: RedactedLog;
  timing?: Partial<OllamaTiming>;
  /** Called after Ollama moved to another port: a gbrain server started before still embeds through the old address. */
  onMoved?: (url: string) => void;
}
