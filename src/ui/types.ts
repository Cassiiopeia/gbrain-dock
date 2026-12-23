import type { FeatureViewMethods } from "./types-features.ts";
import type { AutoSaveStatus } from "../core/contract-backfill.ts";
export type { FeatureViewMethods };
import type { BackupViewMethods } from "./types-backup.ts";
import type { DatabaseViewMethods } from "./types-database.ts";
import type { ConnectionTest, LlmProvider } from "../core/llm.ts";
import type { OllamaInstallProgress } from "../core/contract.ts";
import type { ModelList, ModelListRequest } from "../core/llm-models.ts";
import type { AppConfig } from "../core/config.ts";
import type { describePlan } from "../harness/executor.ts";
import type { OtherBrain } from "../harness/other-brain.ts";
import type { ReplacedOriginal } from "../harness/replaced-entry.ts";
import type { HarnessId, Operation, TargetStatus } from "../harness/types.ts";
import type { FlowStepId, FlowView, HealthView } from "../onboarding/types.ts";
import type { GbrainUpdateState } from "../core/gbrain-update.ts";
import type { DiscoverView } from "../core/contract-discover.ts";
import type { StorageLocation } from "../core/contract.ts";
import type { AddFoldersRequestItem, AddFoldersResult, DocsFolderEntry } from "./types-folders.ts";
import type { LogViewMethods } from "./types-logs.ts";
import type { FeedbackViewMethods } from "./types-feedback.ts";
import type { AdminViewMethods } from "./types-admin.ts";
import type { BrainViewMethods } from "./types-brains.ts";
import type { FirstSetupViewMethods } from "./types-first-setup.ts";
import type { SetupViewMethods } from "./types-setup.ts";
import type { MemoryViewMethods } from "./types-memory.ts";
import type { BackfillViewMethods } from "./types-backfill.ts";
import type { ActivityViewMethods } from "./types-activity.ts";
import type { MetricsViewMethods } from "./types-metrics.ts";
import type { WindowViewMethods } from "./types-window.ts";
import type { ShellPathViewMethods } from "./types-shell-path.ts";

export type { DiscoverCandidate, DiscoverView } from "../core/contract-discover.ts";
export type { StorageLocation } from "../core/contract.ts";
import type { UninstallOptionView } from "../core/uninstall-launch.ts";
import type { UninstallChoices } from "../core/uninstall-dialog.ts";
export type { UninstallChoices, UninstallOptionView };
import type { SettingsResetMethods, NetworkSettings, SettingsPatch, SettingsView, StorageView, UninstallOptions, UninstallPlanView } from "./types-settings.ts";
export type { NetworkSettings, ScheduleSettings, SettingsPatch, SettingsView, StorageView, SummarySettings, UninstallOptions, UninstallPlanView } from "./types-settings.ts";
export type { CaptureItem, MaintenanceProgress } from "../core/maintenance-progress.ts";
export type { AddFoldersRequestItem, AddFoldersResult, DocsFolderEntry, DocsFolderState, DocsSubfolder } from "./types-folders.ts";
export type { LogFileList } from "../logs/files.ts";
export type { LogPage } from "../logs/merge.ts";
export type { FlowStatus, FlowStepId, FlowStepStatus, FlowStepView, FlowView, HealthItem, HealthView, StepProgress } from "../onboarding/types.ts";
export type { GbrainUpdateState } from "../core/gbrain-update.ts";

/** Secret-free plan as the engine prints it: no file contents, JSON values redacted. */
export type PlanView = ReturnType<typeof describePlan>;

/** Thrown by an adapter for a feature this gbrain-dock version does not have; the server answers 501 with code not_available. */
export class UiUnavailableError extends Error {
  readonly code = "not_available";
  constructor(feature: string) {
    super(`${feature}: not available in this version`);
  }
}

/** Which UI features the adapter backs with real engine functions. */
export interface UiFeatures {
  mode: "engine" | "mock";
  /** Stopping the whole serve process (restart of the gbrain server is always available). */
  serveStop: boolean;
  /** Start/stop buttons of the Ollama this app supervises. */
  ollamaControl: boolean;
  ingest: boolean;
  summarySchedule: boolean;
  worklogs: boolean;
  updateChannel: boolean;
}

export type ServiceHealth = "running" | "stopped" | "degraded" | "error";

export interface ComponentStatus {
  id: "gbrain" | "ollama" | "embedding" | "llm";
  name: string;
  health: ServiceHealth;
  detail: string;
  /** Secondary text shown in small grey type or a tooltip. */
  note?: string;
  endpoint?: string;
  latencyMs?: number;
  /** Which start/stop buttons make sense now (Ollama only). */
  actions?: { start: boolean; stop: boolean };
}

/**
 * The logs the management UI can tail: server (everything serve writes), maintenance (the maintenance runs' own
 * lines, taken from it), maintenance-output (what the gbrain import and embed commands printed) and ollama.
 */
export type LogFile = "server" | "maintenance" | "maintenance-output" | "ollama";

export interface LogEntry {
  ts: string;
  level: "info" | "warn" | "error";
  source: string;
  message: string;
}

export interface SystemStatus {
  dockVersion: string;
  gbrainRef: string;
  uptimeSec: number;
  pid: number | null;
  serverState: ServiceHealth;
  /** The gbrain server is starting (after an update, a restart or a stopped maintenance run): shown as "starting", not as a problem. */
  serverStarting?: boolean;
  onboardingCompleted: boolean;
  isRestoreNeeded?: boolean;
  /** Joined a team and keeps no store on this PC: nothing local is missing. */
  isJoinOnly?: boolean;
  components: ComponentStatus[];
  logs: LogEntry[];
  /** A problem the dashboard shows above everything else (for example the gbrain port held by another program). */
  alert?: StatusAlert | null;
  /** The management UI is shown in the browser or the Edge app window because the WebView2 window did not open; the page hides it inside the app window. */
  windowNotice?: WindowNotice | null;
}

export interface WindowNotice {
  title: string;
  /** Shown as it is, for a missing WebView2 Runtime. */
  hint?: string;
  /** Technical reason (the ui-window.log line), shown folded. */
  reason: string;
}

export interface StatusAlert {
  title: string;
  detail: string;
  /** CLI command that fixes it. */
  command?: string;
  /** The screen that fixes it (a button). */
  view?: string;
}

export interface DoctorCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  fixHint?: string;
}

export interface OnboardingState {
  completed: boolean;
  hasApiKey: boolean;
  /** Stored key partly masked (maskSecret); null when none is stored or it cannot be read. Never the full key. */
  apiKeyMasked: string | null;
  checks: DoctorCheck[];
  installSteps: { id: string; label: string; status: "pending" | "running" | "done" | "error"; detail?: string }[];
  /** Whether gbrain-dock starts at Windows sign-in (on by default after install; turned off in settings or the tray). */
  autoStart: boolean;
}

export interface HarnessItem {
  live?: import("../harness/live.ts").Live;
  target: TargetStatus["target"];
  connection: TargetStatus["connection"];
  verification: TargetStatus["verification"];
  findings: TargetStatus["findings"];
  notes: string[];
  /** Toggle state: gbrain-dock's connection is in place and the user has not turned the profile off. */
  enabled: boolean;
  /** The user turned this profile off; automatic paths never reconnect it. */
  optedOut: boolean;
  /** gbrain-dock has never recorded this profile before. */
  isNew: boolean;
  /** The tool's own gbrain entry leads somewhere other than gbrain-dock's server; null when it does not. */
  otherBrain: OtherBrain | null;
  /** The "Use gbrain-dock's brain" button is offered: the tool's own entry leads elsewhere and the harness can swap it after a backup. */
  canReplaceOwnEntry: boolean;
  /** Set after the user had gbrain-dock replace the tool's own entry: where the original is saved (the Restore button puts it back). */
  replacedOriginal: ReplacedOriginal | null;
}

export interface LegacyNoticeView {
  isPending: boolean;
  connections: { harness: string; target: string; label: string }[];
}

export interface LegacyNoticeAnswer {
  /** Tools to disconnect; every tool not listed stays connected. */
  disconnect: { harness: string; target: string }[];
}

export interface HarnessPlanRequest {
  harness: HarnessId;
  targetId: string;
  operation: Operation;
}

export interface HarnessApplyRequest extends HarnessPlanRequest {
  /** Must be true to confirm the user reviewed the plan before applying. */
  confirmed: boolean;
}

/** missing: the folder does not exist (muted, with a hint to remove it); not a failure. */
export type SummarySchedule = "manual" | "hourly" | "daily";

export interface WorklogEntry {
  id: string;
  date: string;
  title: string;
  sessionCount: number;
  tools: string[];
  summary: string;
}

/** Full text of one worklog page. */
export interface WorklogPage {
  date: string;
  id: string;
  markdown: string;
}

export interface SummarizeLastRun {
  startedAt: string;
  finishedAt: string | null;
  trigger: string;
  result: string;
  detail: string | null;
  issues: string[];
}

/** Automatic search of the brain for each prompt of an AI tool; off: no automatic search. */
export interface RecallState {
  mode: "always" | "when_needed" | "off";
  /** One limit for the whole search of a prompt. */
  timeoutSeconds: number;
  limit: number;
  /** After a slow or timed-out search, automatic search rests this long; 0: never. */
  pauseSeconds: number;
}

/** isReset: back to the defaults (the other fields are then ignored). */
export type RecallPatch = Partial<RecallState> & { isReset?: boolean };

export interface CaptureState {
  sessions: boolean;
  maskSecrets: boolean;
  shouldSkipNonConversations: boolean;
  autoSave: AutoSaveStatus;
  recall: RecallState;
  schedule: SummarySchedule;
  scheduleTime: string;
  scheduleDays: string[];
  scheduleTimes: string[];
  nextRunAt: string | null;
  /** Background summaries while the app runs; 0: none. */
  summarizeEveryMinutes: number;
  summarizeRunning: boolean;
  lastSummarize: SummarizeLastRun | null;
  worklogs: WorklogEntry[];
}

export type UpdateChannel = "stable" | "beta";

export interface UpdateState {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  auto: boolean;
  channel: UpdateChannel;
  source: string | null;
  lastCheckedAt: string | null;
  status: "idle" | "checking" | "updating" | "up_to_date" | "error";
  progressPct: number;
  /** A previous version that can be restored from this screen ("" when its number is unknown); absent: none. */
  rollbackVersion?: string;
  releaseNotes: string;
  /** Last check failure (feed unreachable, invalid feed), redacted. */
  error?: string;
  /** A self update is running: the app is about to stop and start again by itself. */
  updating?: { phase: string; message: string; target: string | null } | null;
  /** How the previous self update ended; a rolled-back update is reported here once the old version is back. */
  lastUpdate?: { outcome: "updated" | "rolled_back" | "failed"; fromVersion: string; targetVersion: string; finishedAt: string; error: string | null } | null;
  /** The automatic release check of serve: "auto" above is the setting that counts now (default included). */
  autoCheck?: {
    intervalHours: number;
    nextCheckAt: string | null;
    lastCheckAt: string | null;
    /** The setting comes from config.json (otherwise it is the default for this kind of run). */
    explicit: boolean;
    error: string | null;
    /** A release that is not retried for now (it failed to install), and why. */
    hold: { version: string; until: string; reason: string } | null;
  } | null;
}

/** The provider form: unsaved values for a connection test, or the values to save. apiKey is only sent when typed. */
export interface LlmForm {
  provider: LlmProvider | null; // null: run without AI (save only)
  baseUrl?: string | null;
  model: string;
  claudeBin?: string | null;
  apiKey?: string;
}

export interface LlmState {
  provider: LlmProvider | null;
  /** As configured (empty: provider default); for Ollama its server URL. */
  baseUrl: string;
  /** Where requests go after defaults are applied. */
  effectiveBaseUrl: string | null;
  model: string;
  claudeBin: string | null;
  hasApiKey: boolean;
  /** Stored key partly masked; never the full key. */
  apiKeyMasked: string | null;
  providers: { id: LlmProvider; label: string; group: "commercial" | "custom" | "local"; needsKey: boolean; needsBaseUrl: boolean; defaultBaseUrl: string | null; exampleModel: string }[];
  network: NetworkSettings;
}

/** Contract implemented by either the live engine or the in-memory mock store. */
export interface EngineAdapter extends FeatureViewMethods, AdminViewMethods, LogViewMethods, MemoryViewMethods, BrainViewMethods, FirstSetupViewMethods, SetupViewMethods, FeedbackViewMethods, BackfillViewMethods, ActivityViewMethods, WindowViewMethods, MetricsViewMethods, ShellPathViewMethods, SettingsResetMethods, DatabaseViewMethods, BackupViewMethods {
  getFeatures(): Promise<UiFeatures>;
  getStatus(): Promise<SystemStatus>;
  controlServer(action: "start" | "restart"): Promise<SystemStatus>;
  /** Stops the whole serve process (and with it this UI); the answer comes before the process is gone. */
  stopServe(): Promise<{ stopping: true }>;
  /** Starts or stops the Ollama this app supervises; an Ollama this app did not start is left running. */
  controlOllama(action: "start" | "stop"): Promise<SystemStatus>;
  /** Tail of one log file, newest last, secrets masked. */
  getLogs(file: LogFile, tail?: number): Promise<LogEntry[]>;
  getOnboarding(): Promise<OnboardingState>;
  saveApiKey(apiKey: string): Promise<OnboardingState>;
  /** Full stored key, only for the explicit reveal/copy action. */
  revealApiKey(): Promise<{ apiKey: string }>;
  runDoctor(): Promise<OnboardingState>;
  runSetupInstall(): Promise<OnboardingState>;
  /** Automatic install flow: its current state, and a start (whole flow, or from a failed step on retry). */
  getFlow(): Promise<FlowView>;
  startFlow(from?: FlowStepId): Promise<FlowView>;
  /** Health watch of the dashboard: last result, a check now, and a repair that starts the flow. */
  getHealth(): Promise<HealthView>;
  checkHealth(): Promise<HealthView>;
  repairHealth(): Promise<FlowView>;
  listHarnesses(refresh?: boolean): Promise<HarnessItem[]>;
  planHarness(req: HarnessPlanRequest): Promise<PlanView>;
  applyHarness(req: HarnessApplyRequest): Promise<{ item: HarnessItem; appliedSteps: number }>;
  /** Tools an older version connected without asking: shown once, answered once (keep is the default). */
  getLegacyNotice(): Promise<LegacyNoticeView>;
  answerLegacyNotice(req: LegacyNoticeAnswer): Promise<{ failed: string[] }>;
  listFolders(): Promise<DocsFolderEntry[]>;
  /** hasConfirmedInternalFolder: the user agreed to a folder that holds GBrain's or a tool's own data. */
  addFolder(path: string, options?: { hasConfirmedInternalFolder?: boolean }): Promise<DocsFolderEntry[]>;
  removeFolder(path: string): Promise<DocsFolderEntry[]>;
  ingestFolder(path?: string, options?: { isWhenFree?: boolean }): Promise<DocsFolderEntry[]>;
  /** Shows a registered docs folder (or a folder a "*" entry expands to) in Explorer. */
  openFolder(path: string): Promise<{ opened: string }>;
  /** Folder discovery: starts a job (ai: false skips the model), reads its progress and result, cancels it. */
  startDiscover(opts?: { ai?: boolean }): Promise<DiscoverView>;
  getDiscover(): Promise<DiscoverView>;
  cancelDiscover(): Promise<DiscoverView>;
  /** Asks the AI again for the folders it did not answer (failed requests of the finished search). */
  retryDiscoverAi(): Promise<DiscoverView>;
  /** Adds the proposals the user ticked to config.docsFolders (nothing is ever added by the discovery itself). */
  addFolders(items: AddFoldersRequestItem[]): Promise<AddFoldersResult>;
  /** worklogs: false leaves the (slow to list) worklog table out; the page asks for it with getWorklogs. */
  getCapture(opts?: { worklogs?: boolean }): Promise<CaptureState>;
  getWorklogs(opts?: { limit?: number; offset?: number }): Promise<{ items: WorklogEntry[]; total: number }>;
  updateCapture(patch: Partial<Pick<CaptureState, "sessions" | "maskSecrets" | "shouldSkipNonConversations" | "schedule" | "scheduleTime" | "scheduleDays" | "scheduleTimes">> & { autoSave?: boolean; recall?: RecallPatch }): Promise<CaptureState>;
  runSummarize(): Promise<CaptureState>;
  getWorklog(date: string, id: string): Promise<WorklogPage>;
  getUpdateState(): Promise<UpdateState>;
  checkUpdates(): Promise<UpdateState>;
  updateUpdateSettings(patch: { auto?: boolean; channel?: UpdateChannel; checkIntervalHours?: number }): Promise<UpdateState>;
  /** rollback: back to the previous version; automatic updates are turned off so it is not reinstalled. */
  applyUpdate(request?: { rollback?: boolean }): Promise<UpdateState>;
  getGbrainUpdate(): Promise<GbrainUpdateState>;
  checkGbrainUpdate(): Promise<GbrainUpdateState>;
  updateGbrainSettings(patch: { autoUpdate?: boolean; channel?: string; checkIntervalHours?: number }): Promise<GbrainUpdateState>;
  /** isBusyConfirmed: go on although an AI tool called gbrain in the last minutes (the engine answers code tool_in_use first). */
  applyGbrainUpdate(request?: { isBusyConfirmed?: boolean }): Promise<GbrainUpdateState>;
  rollbackGbrainUpdate(): Promise<GbrainUpdateState>;
  getSettings(): Promise<SettingsView>;
  /** The language model: current choice, connection test with form values, save (config, key, brain). */
  getLlm(): Promise<LlmState>;
  testLlm(form: LlmForm): Promise<ConnectionTest>;
  saveLlm(form: LlmForm): Promise<LlmState>;
  /** Model list of a provider for the typed (or stored) key. */
  listLlmModels(request: ModelListRequest): Promise<ModelList>;
  /** Downloads a chat model into Ollama; progress through ollamaModelPull. */
  pullOllamaModel(request: { model: string; baseUrl: string | null }): Promise<{ queued: true }>;
  ollamaModelPull(): Promise<OllamaInstallProgress | null>;
  saveSettings(patch: SettingsPatch): Promise<SettingsView>;
  /** Where the app keeps things on this PC, with sizes (settings view). */
  getStorage(): Promise<StorageView>;
  openStorage(id: string): Promise<{ opened: string }>;
  /** Removes old backups and download leftovers; returns what was freed and the new sizes. */
  cleanupStorage(): Promise<{ freedBytes: number; removed: number; storage: StorageView }>;
  /** What the uninstall dialog offers besides the program, with the folders and sizes each deletes. */
  getUninstallOptions(): Promise<UninstallOptions>;
  /** What a removal with these choices deletes and keeps, with the reasons, and the backup it makes first. */
  getUninstallPlan(choices: UninstallChoices): Promise<UninstallPlanView>;
  /** Starts the removal with the chosen data (after `confirm` matches the product name). This engine is stopped by it, so the answer may never arrive. */
  runUninstall(confirm: string, choices: UninstallChoices): Promise<{ started: true }>;
}

