import { ADMIN_ROUTES } from "./contract-admin.ts";
import { errorMessage } from "./errors.ts";
import type { LeftOutPages } from "./contract-left-out.ts";
import type { SummarizeProgress } from "./maintenance-progress.ts";
import type { AddressNotice } from "./database-address.ts";
import { ORPHAN_ROUTES } from "./contract-orphans.ts";
export type { AddressNotice };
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
  /** The user home a command with --apply worked on. */
  home?: string;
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
  method: "GET" | "POST" | "PUT" | "DELETE";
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
  { method: "GET", path: "/api/v1/setup/detect", cli: "gbrain-dock setup detect", data: "SetupDetection" },
  { method: "GET", path: "/api/v1/setup/modes", cli: "gbrain-dock setup modes", data: "{ modes: SetupModeView[] }" },
  { method: "POST", path: "/api/v1/setup/step", cli: "(run one step of the first-run guide)", body: "{ mode: string; step: string; answers?: object }", data: "StepRun" },
  { method: "PUT", path: "/api/v1/secrets/api-key", cli: "gbrain-dock setup --api-key-stdin --apply", body: "{ value: string }", data: "{ stored: true }" },
  { method: "GET", path: "/api/v1/onboarding/flow", cli: "gbrain-dock onboard --status", data: "FlowView" },
  { method: "POST", path: "/api/v1/onboarding/flow/start", cli: "gbrain-dock onboard", body: "{ from?: FlowStepId }", data: "FlowView" },
  { method: "GET", path: "/api/v1/health", cli: "(dashboard health watch)", data: "HealthView" },
  { method: "POST", path: "/api/v1/health/check", cli: "(dashboard health watch: check now)", data: "HealthView" },
  { method: "POST", path: "/api/v1/health/repair", cli: "gbrain-dock onboard", data: "FlowView" },
  { method: "GET", path: "/api/v1/config", cli: "gbrain-dock config", data: "AppConfig" },
  { method: "PUT", path: "/api/v1/config", cli: "gbrain-dock config --set k=v --apply", body: "Partial<AppConfig>", data: "AppConfig" },
  { method: "GET", path: "/api/v1/harness", cli: "gbrain-dock harness status", data: "HarnessStatusReport" },
  { method: "POST", path: "/api/v1/harness/plan", cli: "gbrain-dock harness <install|remove|replace> [--harness h] [--target t]", body: "HarnessRequest", data: "HarnessPlanReport" },
  { method: "POST", path: "/api/v1/harness/apply", cli: "gbrain-dock harness <install|remove|replace> ... --apply", body: "HarnessRequest", data: "HarnessApplyReport" },
  { method: "GET", path: "/api/v1/harness/legacy-notice", cli: "(one-time notice: tools an older version connected without asking)", data: "LegacyNoticeView" },
  { method: "POST", path: "/api/v1/harness/legacy-notice/answer", cli: "(answer the notice: disconnect the listed tools, keep the rest)", body: "{ disconnect: { harness: string; target: string }[] }", data: "{ failed: string[] }" },
  { method: "GET", path: "/api/v1/existing-gbrain", cli: "(the gbrain already on this PC: what it is, what runs on it, and the answer given)", data: "ExistingGbrainView" },
  { method: "POST", path: "/api/v1/existing-gbrain/choose", cli: "(answer: use it as is with chosen jobs, start a separate new one, or decide later)", body: "{ choice: \"use-as-is\" | \"separate\" | \"later\"; jobs?: string[] }", data: "ExistingGbrainView" },
  { method: "POST", path: "/api/v1/database-address/use-folder", cli: "(a database variable holds gbrain: use the brain in this folder from now on)", data: "{ chosen: true }" },
  { method: "GET", path: "/api/v1/queue", cli: "gbrain-dock serve --status", data: "QueueSnapshot" },
  { method: "POST", path: "/api/v1/server/restart", cli: "(serve maintenance: restart)", data: "QueueJob" },
  { method: "POST", path: "/api/v1/serve/stop", cli: "gbrain-dock serve --stop", data: "{ pid: number }" },
  { method: "GET", path: "/api/v1/autostart", cli: "gbrain-dock autostart", data: "AutostartStatus" },
  { method: "PUT", path: "/api/v1/autostart", cli: "gbrain-dock autostart <on|off> --apply", body: "{ enabled: boolean }", data: "AutostartStatus" },
  { method: "GET", path: "/api/v1/shell-path", cli: "(macOS: the PATH line omp/pi need, with a preview)", data: "ShellPathView" },
  { method: "PUT", path: "/api/v1/shell-path", cli: "(add the marked PATH line to ~/.zprofile after backing it up)", data: "ShellPathView" },
  { method: "DELETE", path: "/api/v1/shell-path", cli: "(undo: remove the marked PATH line)", data: "ShellPathView" },
  { method: "GET", path: "/api/v1/secrets", cli: "gbrain-dock secret", data: "SecretsStatus" },
  { method: "PUT", path: "/api/v1/secrets/update-token", cli: "gbrain-dock secret set update-token --stdin --apply", body: "{ value: string }", data: "SecretsStatus" },
  { method: "DELETE", path: "/api/v1/secrets/update-token", cli: "(clear the update token)", data: "SecretsStatus" },
  { method: "GET", path: "/api/v1/update/progress", cli: "gbrain-dock update --apply  (progress)", data: "SelfUpdateView" },
  { method: "GET", path: "/api/v1/update", cli: "gbrain-dock update", data: "UpdatePlan" },
  { method: "POST", path: "/api/v1/update/apply", cli: "gbrain-dock update --apply", data: "UpdateResult" },
  { method: "GET", path: "/api/v1/uninstall/options", cli: "gbrain-dock uninstall", data: "UninstallOptions" },
  { method: "POST", path: "/api/v1/uninstall/plan", cli: "gbrain-dock uninstall [--remove-data] [--remove-backups] [--remove-brain] [--remove-ollama]", body: "{ choices: UninstallChoices }", data: "UninstallPlanView" },
  { method: "POST", path: "/api/v1/uninstall/run", cli: "gbrain-dock uninstall --apply [--remove-data] [--remove-backups] [--remove-brain] [--remove-ollama]", body: "{ confirm: string; choices: UninstallChoices }", data: "{ started: true }" },
  { method: "GET", path: "/api/v1/logs", cli: "(serve log tail)", body: "?tail=200&file=server|maintenance|ollama", data: "{ lines: string[] }" },
  { method: "GET", path: "/api/v1/maintenance", cli: "gbrain-dock maintenance", data: "MaintenanceStatus" },
  { method: "POST", path: "/api/v1/maintenance/run", cli: "gbrain-dock maintenance --apply", body: "{ steps?: MaintenanceStepName[] }", data: "QueueJob" },
  { method: "POST", path: "/api/v1/ingest", cli: "gbrain-dock ingest [--source s] [--folder path] --apply", body: "{ source?: string; folder?: string }", data: "QueueJob" },
  { method: "GET", path: "/api/v1/docs", cli: "gbrain-dock ingest", data: "DocsFolderStatus[]" },
  { method: "POST", path: "/api/v1/docs/open", cli: "(open a docs folder in Explorer)", body: "{ path: string }", data: "{ opened: string }" },
  { method: "POST", path: "/api/v1/docs/check", cli: "(ask whether folders hold GBrain's or a tool's own data)", body: "{ paths: string[] }", data: "{ results: { path: string; internal: \"engine-data\" | \"app-state\" | \"tool-folder\" | null }[] }" },
  { method: "POST", path: "/api/v1/docs/discover", cli: "(find document folder candidates)", body: "{ ai?: boolean }", data: "DiscoverView" },
  { method: "GET", path: "/api/v1/docs/discover", cli: "(progress and result of the folder discovery)", data: "DiscoverView" },
  { method: "DELETE", path: "/api/v1/docs/discover", cli: "(cancel the folder discovery)", data: "DiscoverView" },
  { method: "POST", path: "/api/v1/docs/discover/retry-ai", cli: "(ask the AI again for the folders it did not answer)", data: "DiscoverView" },
  { method: "GET", path: "/api/v1/storage", cli: "gbrain-dock storage", data: "StorageLocation[]" },
  { method: "POST", path: "/api/v1/storage/open", cli: "(open a storage folder in the file manager)", body: "{ id: string }", data: "{ opened: string }" },
  { method: "POST", path: "/api/v1/storage/cleanup", cli: "gbrain-dock storage cleanup --apply", data: "StorageCleanup" },
  { method: "POST", path: "/api/v1/summarize", cli: "gbrain-dock summarize --apply", data: "QueueJob" },
  { method: "POST", path: "/api/v1/summarize/retry-failed", cli: "(retry the sessions the last summary failed on)", data: "MaintenanceRun" },
  { method: "GET", path: "/api/v1/maintenance/progress", cli: "gbrain-dock maintenance", data: "MaintenanceProgress" },
  { method: "GET", path: "/api/v1/captures/recent", cli: "(recent captured sessions)", body: "?limit", data: "{ items: CaptureItem[]; total: number }" },
  { method: "GET", path: "/api/v1/captures/auto-save", cli: "(automatic conversation saving)", data: "AutoSaveStatus" },
  { method: "GET", path: "/api/v1/sessions", cli: "(stored sessions overview)", body: "?tool&from&to&state&q&offset&limit", data: "SessionsOverview" },
  { method: "GET", path: "/api/v1/sessions/cleanup", cli: "gbrain-dock sessions cleanup", data: "SessionCleanupPlan" },
  { method: "POST", path: "/api/v1/sessions/cleanup", cli: "gbrain-dock sessions cleanup --apply", data: "SessionCleanupResult" },
  { method: "POST", path: "/api/v1/sessions/cleanup/keep", cli: "gbrain-dock sessions keep <session id> --apply", data: "SessionCleanupPlan" },
  { method: "POST", path: "/api/v1/sessions/cleanup/restore", cli: "gbrain-dock sessions restore --apply", data: "SessionRestoreResult" },
  { method: "GET", path: "/api/v1/memory", cli: "(search or list what gbrain holds)", body: "?q&filter&offset", data: "MemoryList" },
  { method: "GET", path: "/api/v1/memory/own", cli: "(facts and latest memories of a gbrain used as is)", data: "MemoryHome" },
  { method: "GET", path: "/api/v1/memory/page", cli: "(one stored page)", body: "?slug&source", data: "MemoryPage" },
  { method: "POST", path: "/api/v1/memory/delete", cli: "(delete one page or fact)", body: "MemoryDeleteRequest", data: "MemoryDeleteResult" }, ...ORPHAN_ROUTES,
  { method: "GET", path: "/api/v1/logs/merged", cli: "(merged log view)", body: "?limit&cursor&order&sources&level&since&until&q", data: "LogPage" },
  { method: "GET", path: "/api/v1/logs/files", cli: "(log file list)", data: "LogFileList" },
  { method: "POST", path: "/api/v1/ui/window/open", cli: "(open the app window)", data: "{ opened: boolean; mode: string; reason: string | null }" },
  { method: "POST", path: "/api/v1/logs/open", cli: "(open the logs folder in the file manager)", data: "{ opened: string }" },
  { method: "GET", path: "/api/v1/logs/problem", cli: "(red dot of the log menu)", body: "?since", data: "{ lastErrorAt: string | null }" },
  { method: "POST", path: "/api/v1/logs/export", cli: "(support export)", data: "application/zip stream" },
  { method: "GET", path: "/api/v1/feedback/defaults", cli: "(what the feedback form starts with)", data: "{ sender: string; listUrl: string; canAttachImages: boolean }" },
  { method: "GET", path: "/api/v1/feedback/sent", cli: "(feedback reports this PC prepared)", data: "{ items: SentFeedback[] }" },
  { method: "POST", path: "/api/v1/feedback/preview", cli: "(preview of what the feedback would contain)", body: "FeedbackInput", data: "FeedbackPreview" },
  { method: "POST", path: "/api/v1/feedback/send", cli: "(prepare the GitHub issue page)", body: "FeedbackInput", data: "FeedbackResult" },
  { method: "POST", path: "/api/v1/feedback/forget", cli: "(forget a prepared report)", body: "{ id: string }", data: "{ removed: boolean }" },
  { method: "POST", path: "/api/v1/feedback/copy-image", cli: "(copy a saved screenshot to the clipboard)", body: "{ path: string }", data: "{ copied: boolean }" },
  { method: "POST", path: "/api/v1/feedback/reveal", cli: "(show a saved file in the file manager)", body: "{ path: string }", data: "{ opened: boolean }" },
  { method: "POST", path: "/api/v1/feedback/open", cli: "(open a feedback issue page in the browser)", body: "{ url: string }", data: "{ opened: boolean }" },
  { method: "GET", path: "/api/v1/worklogs", cli: "(worklog list)", data: "WorklogEntry[]" },
  { method: "GET", path: "/api/v1/worklogs/page", cli: "(worklog page)", body: "?date=YYYY-MM-DD&id=xxxx", data: "{ date, id, markdown }" },
  { method: "POST", path: "/api/v1/brains/invite", cli: "gbrain-dock team invite create --id x --person n --out file --apply", body: "{ id: string; person: string; read?: string[]; write?: string }", data: "CreatedInvite" },
  { method: "POST", path: "/api/v1/brains/invite/check", cli: "gbrain-dock team invite accept --file f", body: "{ text: string }", data: "{ name: string; url: string }" },
  { method: "POST", path: "/api/v1/brains/invite/accept", cli: "gbrain-dock team invite accept --file f --apply", body: "{ text: string; device?: string }", data: "BrainView" },
  { method: "GET", path: "/api/v1/ollama", cli: "(ollama status)", data: "OllamaStatus" },
  { method: "POST", path: "/api/v1/ollama/start", cli: "(ollama start)", data: "OllamaStatus" },
  { method: "POST", path: "/api/v1/ollama/stop", cli: "(ollama stop)", data: "OllamaStatus" },
  { method: "POST", path: "/api/v1/ollama/install", cli: "gbrain-dock setup --install --apply  (Ollama step)", data: "QueueJob" },
  { method: "POST", path: "/api/v1/ollama/model/install", cli: "gbrain-dock setup --install --apply  (embedding model step)", data: "QueueJob" },
  { method: "GET", path: "/api/v1/gbrain/update", cli: "gbrain-dock gbrain-update", data: "GbrainUpdateState" },
  { method: "POST", path: "/api/v1/gbrain/update/check", cli: "gbrain-dock gbrain-update --check", data: "GbrainUpdateState" },
  { method: "POST", path: "/api/v1/gbrain/update/apply", cli: "gbrain-dock gbrain-update --apply", body: "{ force?: boolean }", data: "GbrainUpdateState" },
  { method: "POST", path: "/api/v1/gbrain/update/rollback", cli: "gbrain-dock gbrain-update --rollback --apply", data: "GbrainUpdateState" },
  { method: "GET", path: "/api/v1/activity", cli: "(management UI dashboard)", data: "ActivitySnapshot" },
  { method: "POST", path: "/api/v1/activity/stop", cli: "(management UI dashboard)", body: "{ id: string }", data: "{ stopped: boolean }" },
  { method: "GET", path: "/api/v1/metrics", cli: "(management UI dashboard)", data: "MetricsView" },
  ...ADMIN_ROUTES,
];

/** Steps of one maintenance run, in the order they run. */
export type MaintenanceStepName = "import" | "embed" | "summarize";

export interface MaintenanceStep {
  name: MaintenanceStepName | string;
  /** running | ok | skipped | exit N | timeout | failed */
  result: string;
  seconds: number;
  detail: string | null;
  /** Embed step: chunks done and total as gbrain last reported them; kept when the step ends early. */
  progress?: { done: number; total: number; /** Expected finish, ISO, from the speed so far. */ etaAt?: string };
}

export interface MaintenanceRun {
  /** recovery: the health watch saw Ollama and the embedding model work again (embed only). */
  trigger: "schedule" | "manual" | "recovery" | "background";
  startedAt: string;
  finishedAt: string | null;
  steps: MaintenanceStep[];
  issues: string[];
  /** The entries of `issues` that come from the session summaries. Their text is translated, so screens cannot tell them apart by it. */
  summaryIssues?: string[];
  /** Docs folders this run imports (changed since their last import); set once the run has compared them. */
  importing?: { source: string; folder: string }[];
  /** The steps this run was asked to do (import, embed, summarize), set when it starts. */
  planned?: MaintenanceStepName[];
  /** Progress of the session summaries (the summarize step), updated as each session is handled. */
  summarize?: SummarizeProgress;
  /** The user stopped the run; the steps that did not run are not in `steps`. */
  cancelled?: boolean;
}

export interface MaintenanceStatus {
  schedule: { enabled: boolean; days: string[]; times: string[]; nextRunAt: string | null };
  summarize: { enabled: boolean; provider: string; model: string; retentionDays: number };
  running: MaintenanceRun | null;
  last: MaintenanceRun | null;
  /** The latest run of each screen's work, however long ago. */
  kept?: Partial<Record<MaintenanceScope, MaintenanceRun | null>>;
}

/** The screen a run's steps belong to: documents (import, embed) or session summaries. */
export type MaintenanceScope = "index" | "summary";

/** One folder a docs entry stands for (a "*" pattern stands for several), with what the last runs recorded. */
export interface ImportCounts {
  imported: number;
  unchanged: number;
  skipped: number;
  failed: number;
}

export interface DocsTargetStatus {
  counts?: ImportCounts;
  folder: string;
  /** idle: waiting for the next run; indexing: a run is importing it now; error: the last attempt failed or the folder is gone. */
  status: "idle" | "indexing" | "error" | "missing";
  /** Documents (files with the entry's extensions) counted at the last successful import or check; null before the first. */
  docCount: number | null;
  /** Last successful import, or the last run that found it unchanged. */
  lastIndexedAt: string | null;
  error: string | null;
  /** The error is a folder that could not be read, whole or in part; the text is ready to show. */
  isUnreadable?: boolean;
  /** The error said in words for this screen, when its kind is one the screen cannot tell from the text. */
  reason?: string;
  /** Pages already in the brain from subfolders this entry leaves out; they are only reported, never deleted. */
  leftOutPages?: LeftOutPages;
  /** Documents changed since the last import (the next run will import them); false while indexing, on error or when missing. */
  changed: boolean;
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
  /** The chat model this download is for; absent for Ollama itself and the embedding model. */
  model?: string;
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
  server: { state: "running" | "starting" | "stopped" | "maintenance" | "failed"; pid: number | null; port: number; version: string | null; lastError: string | null; lastErrorSaid?: string | null; conflict?: PortConflict | null; external?: ExternalServer | null; addressNotice?: AddressNotice | null; /** Stopped here, yet a gbrain server gbrain-dock did not start answers on the port (a port forward, for example). */ isReachedOnly?: boolean };
  ollama: { reachable: boolean; model: boolean; managed?: boolean; state?: OllamaStatus["state"] };
  /** rejected: the AI provider refused the stored key (HTTP 401/403) in its last answer. */
  apiKey: { stored: boolean; rejected?: boolean };
  /** ready: provider and model chosen, plus a key when the provider needs one (see llmReady). Local models need none. */
  llm: { ready: boolean; needsKey: boolean };
  /** The local brain exists: setup is done even with no language model (gbrain search and the AI tools need none). */
  isBrainReady: boolean;
  /** A brain was set up here and its config.json cannot be read. */
  isBrainConfigDamaged?: boolean;
  /** A backup holds the brain and it is not back in place: roll back, do not set up anew. */
  isRestoreNeeded?: boolean;
  queue: QueueSnapshot;
  update: { auto: boolean; current: string; latest: string | null };
  /** Why the management UI was last shown in the Edge app window or the browser instead of the WebView2 window; null when it was the WebView2 window. */
  windowFallback: { mode: "edge-app" | "browser"; reason: string; runtimeMissing: boolean; at: string } | null;
}

/** Sign-in autostart as the engine reads it; isolated (--home) runs never change the registry. */
export interface AutostartStatus {
  enabled: boolean;
  isolated: boolean;
  /** Who last decided it (autostart.json), null before any choice. */
  choice: { enabled: boolean; by: "user" | "default"; at: string } | null;
}

/** Which secrets are stored; values never leave the engine. */
export type SecretsStatus = Record<"api-key" | "mcp-token" | "update-token", { stored: boolean }>;

/** One place gbrain-dock puts things on the PC. */
export interface StorageLocation {
  id: "program" | "data" | "backups" | "brain" | "docs" | "ollama" | "ollama-models";
  label: string;
  path: string;
  exists: boolean;
  /** Bytes on disk; null when the folder is missing or sizes were not asked for. */
  bytes: number | null;
  /** true while the size is still being measured (GET /storage answers before the folders are walked). */
  sizePending?: boolean;
  /** What uninstall does with it. */
  onUninstall: "removed" | "kept";
}

export interface StorageCleanup {
  removed: string[];
  freedBytes: number;
}

/**
 * A `gbrain serve --http` the user started themselves holds this brain. gbrain-dock never stops it and never starts a second
 * server on the same data. adopted: it listens on gbrain-dock's own port, so gbrain-dock uses it as is. blocked: it listens
 * on another port, so gbrain-dock waits and `fix` points the tools at it.
 */
export interface ExternalServer {
  pid: number;
  port: number | null;
  mode: "adopted" | "blocked";
  /** The command that makes gbrain-dock use that server (blocked mode); null when none applies. */
  fix: string | null;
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
  /** Milliseconds the gbrain server was stopped for this job (before the stop > healthy again); absent for a job that kept it running. */
  serverDownMs?: number | null;
}

export interface QueueSnapshot {
  running: QueueJob | null;
  queued: QueueJob[];
  recent: QueueJob[];
}

export interface HarnessRequest {
  /** replace: take over the tool's own gbrain entry after a backup (a named target only). */
  operation: "install" | "remove" | "replace";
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
