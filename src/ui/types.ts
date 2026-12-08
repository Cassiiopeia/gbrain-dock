import type { ConnectionTest, LlmProvider } from "../core/llm.ts";
import type { AppConfig } from "../core/config.ts";
import type { describePlan } from "../harness/executor.ts";
import type { HarnessId, Operation, TargetStatus } from "../harness/types.ts";
import type { FlowStepId, FlowView, HealthView } from "../onboarding/types.ts";
import type { GbrainUpdateState } from "../core/gbrain-update.ts";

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
  /** Start/stop of the gbrain server (restart is always available). */
  serverStartStop: boolean;
  ingest: boolean;
  summarySchedule: boolean;
  worklogs: boolean;
  updateChannel: boolean;
  /** Moving the data folder (stateDir / gbrainHome). */
  dataDirEdit: boolean;
}

export type ServiceHealth = "running" | "stopped" | "degraded" | "error";

export interface ComponentStatus {
  id: "gbrain" | "ollama" | "embedding" | "workhorse";
  name: string;
  health: ServiceHealth;
  detail: string;
  endpoint?: string;
  latencyMs?: number;
}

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
  onboardingCompleted: boolean;
  components: ComponentStatus[];
  logs: LogEntry[];
  /** A problem the dashboard shows above everything else (for example the gbrain port held by another program). */
  alert?: StatusAlert | null;
}

export interface StatusAlert {
  title: string;
  detail: string;
  /** CLI command that fixes it. */
  command?: string;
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

export type DocsFolderState = "idle" | "indexing" | "error";

/** One folder on disk: a plain entry's own folder, or one folder a "*" entry expands to. */
export interface DocsSubfolder {
  path: string;
  /** Documents counted at the last import or check; null before the first run reached the folder. */
  docCount: number | null;
  lastIndexedAt: string | null;
  status: DocsFolderState;
  error?: string;
}

/** A registered docs folder (config.docsFolders entry) with its state summed over its folders. */
export interface DocsFolderEntry {
  /** As registered; may hold one "*" segment. */
  path: string;
  source: string;
  extensions: string[];
  wildcard: boolean;
  /** The <home>\gbrain folder created on the first install. */
  isDefault: boolean;
  /** Sum over the folders; null when no run has counted any of them yet. */
  docCount: number | null;
  /** Latest over the folders. */
  lastIndexedAt: string | null;
  /** indexing when any folder is, else error when any folder failed (or a pattern matches none), else idle. */
  status: DocsFolderState;
  error?: string;
  folders: DocsSubfolder[];
}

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

export interface CaptureState {
  sessions: boolean;
  maskSecrets: boolean;
  schedule: SummarySchedule;
  scheduleTime: string;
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
  releaseNotes: string;
  /** Last check failure (feed unreachable, invalid feed), redacted. */
  error?: string;
}

/** Company network settings shown and edited in Settings (see core/network.ts). */
export interface NetworkSettings {
  proxy: string | null;
  noProxy: string | null;
  verifyTls: boolean;
  caFile: string | null;
  npmRegistry: string | null;
  ollamaReleaseUrl: string;
  /** The Ollama embeddings go to (config.ollama.url). */
  ollamaUrl: string;
  /** ollama.url is on another computer: never install, start or pull locally. */
  ollamaRemote: boolean;
}

/** The provider form: unsaved values for a connection test, or the values to save. apiKey is only sent when typed. */
export interface LlmForm {
  provider: LlmProvider;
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

export interface SettingsView {
  port: number;
  uiPort: number;
  dataDir: string;
  updateSource: string | null;
  hasUpdateToken: boolean;
  hasApiKey: boolean;
  /** Same masked form as OnboardingState.apiKeyMasked. */
  apiKeyMasked: string | null;
  autoStart: boolean;
  language: AppConfig["language"];
  network: NetworkSettings;
  /** win32 | darwin | linux: the UI words autostart and paths per platform. */
  platform: string;
}

export interface SettingsPatch {
  port?: number;
  uiPort?: number;
  dataDir?: string;
  updateSource?: string | null;
  updateToken?: string | null;
  autoStart?: boolean;
  language?: AppConfig["language"];
  network?: Partial<NetworkSettings>;
}

/** Contract implemented by either the live engine or the in-memory mock store. */
export interface EngineAdapter {
  getFeatures(): Promise<UiFeatures>;
  getStatus(): Promise<SystemStatus>;
  controlServer(action: "start" | "stop" | "restart"): Promise<SystemStatus>;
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
  listHarnesses(): Promise<HarnessItem[]>;
  planHarness(req: HarnessPlanRequest): Promise<PlanView>;
  applyHarness(req: HarnessApplyRequest): Promise<{ item: HarnessItem; appliedSteps: number }>;
  listFolders(): Promise<DocsFolderEntry[]>;
  addFolder(path: string): Promise<DocsFolderEntry[]>;
  removeFolder(path: string): Promise<DocsFolderEntry[]>;
  ingestFolder(path?: string): Promise<DocsFolderEntry[]>;
  /** Shows a registered docs folder (or a folder a "*" entry expands to) in Explorer. */
  openFolder(path: string): Promise<{ opened: string }>;
  getCapture(): Promise<CaptureState>;
  updateCapture(patch: Partial<Pick<CaptureState, "sessions" | "maskSecrets" | "schedule" | "scheduleTime">>): Promise<CaptureState>;
  getWorklog(date: string, id: string): Promise<WorklogPage>;
  getUpdateState(): Promise<UpdateState>;
  checkUpdates(): Promise<UpdateState>;
  updateUpdateSettings(patch: { auto?: boolean; channel?: UpdateChannel }): Promise<UpdateState>;
  applyUpdate(): Promise<UpdateState>;
  getGbrainUpdate(): Promise<GbrainUpdateState>;
  checkGbrainUpdate(): Promise<GbrainUpdateState>;
  updateGbrainSettings(patch: { autoUpdate?: boolean; channel?: string }): Promise<GbrainUpdateState>;
  applyGbrainUpdate(): Promise<GbrainUpdateState>;
  rollbackGbrainUpdate(): Promise<GbrainUpdateState>;
  getSettings(): Promise<SettingsView>;
  /** The language model: current choice, connection test with form values, save (config, key, brain). */
  getLlm(): Promise<LlmState>;
  testLlm(form: LlmForm): Promise<ConnectionTest>;
  saveLlm(form: LlmForm): Promise<LlmState>;
  saveSettings(patch: SettingsPatch): Promise<SettingsView>;
}
