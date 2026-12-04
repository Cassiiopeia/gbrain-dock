import { errorMessage } from "./errors.ts";

// CLI JSON contract shared by every command.
// Every command prints exactly one JSON document on stdout:
//   { ok, command, code, apply, data?, error?, next? }
// Plans are printed without --apply; the same command with --apply performs them.

export const CONTRACT_VERSION = 1;

export interface CommandResult<T = unknown> {
  ok: boolean;
  command: string;
  /** Machine-readable outcome: plan | applied | up_to_date | status | error codes ... */
  code: string;
  /** True only when the command wrote something. */
  apply: boolean;
  data?: T;
  error?: { code: string; message: string; hint?: string };
  /** Human hint for the next step (a command line or an instruction). */
  next?: string | null;
  contract_version: number;
}

export class DockError extends Error {
  constructor(public code: string, message: string, public hint?: string) {
    super(message);
  }
}

export function ok<T>(command: string, code: string, data: T, opts: { apply?: boolean; next?: string | null } = {}): CommandResult<T> {
  return { ok: true, command, code, apply: opts.apply ?? false, data, next: opts.next ?? null, contract_version: CONTRACT_VERSION };
}

export function fail(command: string, err: unknown): CommandResult {
  const e = err instanceof DockError ? err : new DockError("internal_error", errorMessage(err));
  return {
    ok: false,
    command,
    code: e.code,
    apply: false,
    error: { code: e.code, message: e.message, hint: e.hint },
    next: e.hint ?? null,
    contract_version: CONTRACT_VERSION,
  };
}

// Engine API of `gbrain-dock serve` on 127.0.0.1:<config.uiPort>: every route answers with the CommandResult envelope the CLI prints.
// Each /api request carries X-GBRAIN-DOCK-Token with the content of <stateDir>/run/ui-token (regenerated on each serve start).
// Write routes follow the CLI's two steps: POST .../plan returns a plan, POST .../apply with the same body performs it.

export const ENGINE_API_PREFIX = "/api/v1";
export const ENGINE_TOKEN_HEADER = "X-GBRAIN-DOCK-Token";

export interface EngineRoute {
  method: "GET" | "POST" | "PUT";
  path: string;
  /** CLI equivalent, for the UI's "show command" and for docs. */
  cli: string;
  body?: string;
  data: string;
}

/** The routes `gbrain-dock serve` exposes. Keep this list and src/serve/api.ts in step. */
export const ENGINE_ROUTES: EngineRoute[] = [
  { method: "GET", path: "/api/v1/status", cli: "gbrain-dock status", data: "EngineStatus" },
  { method: "GET", path: "/api/v1/doctor", cli: "gbrain-dock doctor", data: "DoctorReport" },
  { method: "POST", path: "/api/v1/setup/plan", cli: "gbrain-dock setup", body: "SetupRequest", data: "SetupPlan" },
  { method: "POST", path: "/api/v1/setup/apply", cli: "gbrain-dock setup --apply", body: "SetupRequest", data: "SetupResult" },
  { method: "PUT", path: "/api/v1/secrets/api-key", cli: "gbrain-dock setup --api-key-stdin --apply", body: "{ value: string }", data: "{ stored: true }" },
  { method: "GET", path: "/api/v1/onboarding/flow", cli: "gbrain-dock onboard --status", data: "FlowView" },
  { method: "POST", path: "/api/v1/onboarding/flow/start", cli: "gbrain-dock onboard", body: "{ from?: FlowStepId }", data: "FlowView" },
  { method: "GET", path: "/api/v1/health", cli: "(dashboard health watch)", data: "HealthView" },
  { method: "POST", path: "/api/v1/health/check", cli: "(dashboard health watch: check now)", data: "HealthView" },
  { method: "POST", path: "/api/v1/health/repair", cli: "gbrain-dock onboard", data: "FlowView" },
  { method: "GET", path: "/api/v1/config", cli: "gbrain-dock config", data: "AppConfig" },
  { method: "PUT", path: "/api/v1/config", cli: "gbrain-dock config --set k=v --apply", body: "Partial<AppConfig>", data: "AppConfig" },
  { method: "GET", path: "/api/v1/harness", cli: "gbrain-dock harness status", data: "HarnessStatusReport" },
  { method: "POST", path: "/api/v1/harness/plan", cli: "gbrain-dock harness <install|remove> [--harness h] [--target t]", body: "HarnessRequest", data: "HarnessPlanReport" },
  { method: "POST", path: "/api/v1/harness/apply", cli: "gbrain-dock harness <install|remove> ... --apply", body: "HarnessRequest", data: "HarnessApplyReport" },
  { method: "GET", path: "/api/v1/queue", cli: "gbrain-dock serve --status", data: "QueueSnapshot" },
  { method: "POST", path: "/api/v1/server/restart", cli: "(serve maintenance: restart)", data: "QueueJob" },
  { method: "GET", path: "/api/v1/update", cli: "gbrain-dock update", data: "UpdatePlan" },
  { method: "POST", path: "/api/v1/update/apply", cli: "gbrain-dock update --apply", data: "UpdateResult" },
  { method: "GET", path: "/api/v1/logs", cli: "(serve log tail)", body: "?tail=200&file=server|maintenance|ollama", data: "{ lines: string[] }" },
  { method: "GET", path: "/api/v1/maintenance", cli: "gbrain-dock maintenance", data: "MaintenanceStatus" },
  { method: "POST", path: "/api/v1/maintenance/run", cli: "gbrain-dock maintenance --apply", body: "{ steps?: MaintenanceStepName[] }", data: "QueueJob" },
  { method: "POST", path: "/api/v1/ingest", cli: "gbrain-dock ingest [--source s] [--folder path] --apply", body: "{ source?: string; folder?: string }", data: "QueueJob" },
  { method: "GET", path: "/api/v1/docs", cli: "gbrain-dock ingest", data: "DocsFolderStatus[]" },
  { method: "POST", path: "/api/v1/docs/open", cli: "(open a docs folder in Explorer)", body: "{ path: string }", data: "{ opened: string }" },
  { method: "POST", path: "/api/v1/summarize", cli: "gbrain-dock summarize --apply", data: "QueueJob" },
  { method: "GET", path: "/api/v1/worklogs", cli: "(worklog list)", data: "WorklogEntry[]" },
  { method: "GET", path: "/api/v1/worklogs/page", cli: "(worklog page)", body: "?date=YYYY-MM-DD&id=xxxx", data: "{ date, id, markdown }" },
  { method: "GET", path: "/api/v1/ollama", cli: "(ollama status)", data: "OllamaStatus" },
  { method: "POST", path: "/api/v1/ollama/start", cli: "(ollama start)", data: "OllamaStatus" },
  { method: "POST", path: "/api/v1/ollama/stop", cli: "(ollama stop)", data: "OllamaStatus" },
  { method: "POST", path: "/api/v1/ollama/install", cli: "gbrain-dock setup --install --apply  (Ollama step)", data: "QueueJob" },
  { method: "POST", path: "/api/v1/ollama/model/install", cli: "gbrain-dock setup --install --apply  (embedding model step)", data: "QueueJob" },
  { method: "GET", path: "/api/v1/gbrain/update", cli: "gbrain-dock gbrain-update", data: "GbrainUpdateState" },
  { method: "POST", path: "/api/v1/gbrain/update/check", cli: "gbrain-dock gbrain-update --check", data: "GbrainUpdateState" },
  { method: "POST", path: "/api/v1/gbrain/update/apply", cli: "gbrain-dock gbrain-update --apply", body: "{ force?: boolean }", data: "GbrainUpdateState" },
  { method: "POST", path: "/api/v1/gbrain/update/rollback", cli: "gbrain-dock gbrain-update --rollback --apply", data: "GbrainUpdateState" },
];

/** Steps of one maintenance run, in the order they run. */
export type MaintenanceStepName = "import" | "embed" | "summarize";

export interface MaintenanceStep {
  name: MaintenanceStepName | string;
  /** running | ok | skipped | exit N | timeout | failed */
  result: string;
  seconds: number;
  detail: string | null;
}

export interface MaintenanceRun {
  /** recovery: the health watch saw Ollama and the embedding model work again (embed only). */
  trigger: "schedule" | "manual" | "recovery";
  startedAt: string;
  finishedAt: string | null;
  steps: MaintenanceStep[];
  issues: string[];
  /** Docs folders this run imports (changed since their last import); set once the run has compared them. */
  importing?: { source: string; folder: string }[];
}

export interface MaintenanceStatus {
  schedule: { enabled: boolean; days: string[]; times: string[]; nextRunAt: string | null };
  summarize: { enabled: boolean; provider: string; model: string; retentionDays: number };
  running: MaintenanceRun | null;
  last: MaintenanceRun | null;
}

/** One folder a docs entry stands for (a "*" pattern stands for several), with what the last runs recorded. */
export interface DocsTargetStatus {
  folder: string;
  /** idle: waiting for the next run; indexing: a run is importing it now; error: the last attempt failed or the folder is gone. */
  status: "idle" | "indexing" | "error";
  /** Documents (files with the entry's extensions) counted at the last successful import or check; null before the first. */
  docCount: number | null;
  /** Last successful import, or the last run that found it unchanged. */
  lastIndexedAt: string | null;
  error: string | null;
}

/** A config.json docsFolders entry with the state of every folder it stands for. */
export interface DocsFolderStatus {
  path: string;
  source: string;
  extensions: string[];
  wildcard: boolean;
  /** The <home>\gbrain folder setup added on the first install. */
  isDefault: boolean;
  targets: DocsTargetStatus[];
}

export interface WorklogEntry {
  date: string;
  id: string;
  title: string;
  cwd: string | null;
  model: string | null;
}

export interface OllamaStatus {
  /** Whether gbrain-dock starts and watches Ollama (config.ollama.manage). */
  managed: boolean;
  /** running: answers; starting; stopped; failed; external: answers but gbrain-dock did not start it. */
  state: "running" | "starting" | "stopped" | "failed" | "external";
  pid: number | null;
  url: string;
  version: string | null;
  model: string;
  modelInstalled: boolean;
  lastError: string | null;
  /** Latest progress of an Ollama or model install started through the engine API; null when none ran. */
  install?: OllamaInstallProgress | null;
}

export interface OllamaInstallProgress {
  /** "ollama: download", "model: registry download", ..., "done" or "failed". */
  phase: string;
  pct: number | null;
  bytes: number;
  total: number | null;
  error: string | null;
}

export interface EngineStatus {
  version: string;
  home: string;
  server: { state: "running" | "starting" | "stopped" | "maintenance" | "failed"; pid: number | null; port: number; version: string | null; lastError: string | null; conflict?: PortConflict | null };
  ollama: { reachable: boolean; model: boolean; managed?: boolean; state?: OllamaStatus["state"] };
  apiKey: { stored: boolean };
  queue: QueueSnapshot;
  update: { auto: boolean; current: string; latest: string | null };
}

/** The gbrain port is held by a process gbrain-dock did not start; gbrain-dock never stops it and does not retry on its own. */
export interface PortConflict {
  port: number;
  /** "gbrain" when the holder answers /health like a gbrain server. */
  holder: "gbrain" | "other";
  holderVersion: string | null;
  /** A port nobody listens on, to move this gbrain-dock to. */
  suggestedPort: number | null;
  /** The command that moves this gbrain-dock to the suggested port. */
  fix: string;
}

export interface QueueJob {
  id: string;
  kind: "restart" | "gbrain_cli" | "auth_token" | "gbrain_upgrade" | "import" | "self_update" | "maintenance" | "summarize";
  label: string;
  state: "queued" | "running" | "done" | "failed";
  createdAt: string;
  finishedAt: string | null;
  detail: string | null;
}

export interface QueueSnapshot {
  running: QueueJob | null;
  queued: QueueJob[];
  recent: QueueJob[];
}

export interface HarnessRequest {
  operation: "install" | "remove";
  harness?: string;
  target?: string;
}

export interface SetupRequest {
  /** Write-only: never echoed back. */
  apiKey?: string;
  /** Replaces the docs folder list with these paths (a known path keeps its source and extensions). */
  docsFolders?: string[];
  caFile?: string | null;
  installMissing?: boolean;
}
