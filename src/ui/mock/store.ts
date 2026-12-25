import { mockSetupAndBrains } from "./setup.ts";
import { mockLlmMethods } from "./store-llm.ts";
import { DEFAULT_CONFIG } from "../../core/config.ts";
import { mockOpsMethods } from "./store-ops.ts";
import { mockStorageMethods } from "./store-storage.ts";
import { mockSettingsResetMethods } from "./store-settings-reset.ts";
import { mockViewMethods } from "./store-views.ts";
import { withMockDiscover } from "./store-discover.ts";
import { maskSecret, redactText } from "../../core/redact.ts";
import { hasDockConnection } from "../../harness/choices.ts";
import { describePlan } from "../../harness/executor.ts";
import type { HarnessId } from "../../harness/types.ts";
import type {
  CaptureState,
  DocsFolderEntry,
  EngineAdapter,
  HarnessApplyRequest,
  HarnessItem,
  HarnessPlanRequest,
  LogEntry,
  OnboardingState,
  ServiceHealth,
  SettingsPatch,
  SettingsView,
  SystemStatus,
  UpdateState,
} from "../types.ts";
import { mockUpdateMethods } from "./store-update.ts";
import { applyRecallPatch, applyScheduleSettings, SEED_API_KEY, SEED_LOGS, seedMockData } from "./store-fixtures.ts";
import { mockGbrainUpdateMethods } from "./store-gbrain-update.ts";
import { mockDatabaseMethods } from "./database.ts";
import { mockRecommendedMethods } from "./recommended.ts";
import { mockFirstSetupMethods, mockLegacyNoticeMethods } from "./first-setup.ts";
import { mockFlowMethods } from "./store-flow.ts";
import { buildMockPlan } from "./store-plan.ts";
import { m, setLanguage } from "../../core/i18n.ts";
/** Everything one mock adapter remembers between calls. */
export interface MockState {
  serverState: ServiceHealth;
  ollamaRunning: boolean;
  pid: number | null;
  startedAt: number;
  onboardingCompleted: boolean;
  storedApiKey: string | null;
  logs: LogEntry[];
  onboarding: OnboardingState;
  harnesses: HarnessItem[];
  folders: DocsFolderEntry[];
  capture: CaptureState;
  updateState: UpdateState;
  settings: SettingsView;
}

function makeLog(state: MockState, level: LogEntry["level"], source: string, message: string): LogEntry {
  return { ts: new Date().toISOString(), level, source, message: redactText(message, [state.storedApiKey]) };
}

export function pushLog(state: MockState, level: LogEntry["level"], source: string, message: string): void {
  state.logs.push(makeLog(state, level, source, message));
  if (state.logs.length > 80) state.logs.shift();
}

function createMockState(firstRun = false): MockState {
  const state: MockState = {
    serverState: "running",
    ollamaRunning: true,
    pid: 18420,
    startedAt: Date.now() - 42 * 60 * 1000,
    onboardingCompleted: !firstRun,
    storedApiKey: firstRun ? null : SEED_API_KEY,
    logs: [],
    ...seedMockData(firstRun),
  };
  state.logs = SEED_LOGS.map(([level, source, message]) => makeLog(state, level, source, message));
  return state;
}

function buildComponents(state: MockState): SystemStatus["components"] {
  const { serverState, storedApiKey, settings, ollamaRunning } = state;
  const isRunning = serverState === "running";
  const isStopped = serverState === "stopped";
  return [
    {
      id: "gbrain",
      name: m("store.01"),
      health: serverState,
      detail: isRunning ? `${m("store.02", { port: settings.port })}` : m("store.03"),
      endpoint: `http://127.0.0.1:${settings.port}/mcp`,
      latencyMs: isRunning ? 4 : undefined,
    },
    {
      id: "ollama",
      name: "Ollama",
      health: isStopped ? "stopped" : "running",
      detail: isStopped ? m("store.04") : m("store.05"),
      endpoint: DEFAULT_CONFIG.ollama.url,
      latencyMs: isStopped ? undefined : 11,
    },
    { id: "embedding", name: m("store.06"), health: isStopped ? "stopped" : "running", detail: `${DEFAULT_CONFIG.ollama.embeddingModel} (${DEFAULT_CONFIG.ai.embeddingDimensions}d)` },
    {
      id: "llm",
      name: m("engine-mappers.llm"),
      health: storedApiKey ? "running" : "error",
      detail: storedApiKey ? `${DEFAULT_CONFIG.ai.chatModel} ${m("store.07")}` : m("store.08"),
      endpoint: DEFAULT_CONFIG.ai.baseUrl,
      latencyMs: storedApiKey ? 42 : undefined,
    },
  ];
}

function buildStatus(state: MockState): SystemStatus {
  const isRunning = state.serverState === "running";
  return {
    dockVersion: state.updateState.currentVersion,
    gbrainRef: DEFAULT_CONFIG.gbrain.pinnedRef,
    uptimeSec: isRunning ? Math.max(1, Math.floor((Date.now() - state.startedAt) / 1000)) : 0,
    pid: isRunning ? state.pid : null,
    serverState: state.serverState,
    onboardingCompleted: state.onboardingCompleted,
    components: buildComponents(state),
    logs: [...state.logs],
  };
}

function findHarness(state: MockState, harness: HarnessId, targetId: string): HarnessItem {
  const harnessItem = state.harnesses.find((h) => h.target.harness === harness && h.target.id === targetId);
  if (!harnessItem) throw new Error(`Harness target not found: ${harness}/${targetId}`);
  return harnessItem;
}

function serverMethods(state: MockState, listBrains: EngineAdapter["listBrains"]): Pick<EngineAdapter, "getStatus" | "getFeatures" | "controlServer"> {
  const getStatus = async () => {
    const status = buildStatus(state);
    return (await listBrains()).isJoinOnly ? { ...status, isJoinOnly: true, onboardingCompleted: true } : status;
  };
  return {
    getStatus,
    async getFeatures() {
      return { mode: "mock" as const, serveStop: true, ollamaControl: true, ingest: true, summarySchedule: true, worklogs: true, updateChannel: true };
    },
    async controlServer(action) {
      state.serverState = "running";
      state.pid = 18420 + Math.floor(Math.random() * 500);
      state.startedAt = Date.now();
      pushLog(state, "info", "gbrain-dock", `gbrain HTTP MCP server ${action === "start" ? "started" : "restarted"} on 127.0.0.1:${state.settings.port}`);
      return getStatus();
    },
  };
}

function onboardingMethods(state: MockState): Pick<EngineAdapter, "getOnboarding" | "saveApiKey" | "revealApiKey" | "runDoctor" | "runSetupInstall"> {
  return {
    async getOnboarding() {
      return { ...state.onboarding };
    },
    async saveApiKey(apiKey) {
      const trimmed = apiKey.trim();
      if (trimmed.length < 8) throw new Error(m("store.09"));
      state.storedApiKey = trimmed;
      state.settings.hasApiKey = true;
      state.settings.apiKeyMasked = maskSecret(trimmed);
      state.onboarding = {
        ...state.onboarding,
        hasApiKey: true,
        apiKeyMasked: maskSecret(trimmed),
        checks: state.onboarding.checks.map((c) => (c.id === "apikey" ? { ...c, ok: true, detail: m("store.10") } : c)),
      };
      pushLog(state, "info", "setup", "API key saved to secrets/ (value redacted)");
      return { ...state.onboarding };
    },
    async revealApiKey() {
      if (!state.storedApiKey) throw new Error(m("store.11"));
      return { apiKey: state.storedApiKey };
    },
    async runDoctor() {
      const hasKey = !!state.storedApiKey;
      state.onboarding = {
        ...state.onboarding,
        checks: state.onboarding.checks.map((c) => (c.id === "apikey" ? { ...c, ok: hasKey, detail: hasKey ? m("store.10") : m("store.12") } : c)),
      };
      const { checks } = state.onboarding;
      pushLog(state, "info", "doctor", `Environment check completed (${checks.filter((c) => c.ok).length}/${checks.length} passed)`);
      return { ...state.onboarding };
    },
    async runSetupInstall() {
      state.onboardingCompleted = true;
      state.onboarding = {
        ...state.onboarding,
        completed: true,
        installSteps: state.onboarding.installSteps.map((s) => ({ ...s, status: "done", detail: m("store.13") })),
      };
      pushLog(state, "info", "setup", "Onboarding installation completed");
      return { ...state.onboarding };
    },
  };
}

/** Findings after a mock apply: none after remove, gbrain-dock-managed entries after install. */
function appliedFindings(harnessItem: HarnessItem, operation: HarnessApplyRequest["operation"]): HarnessItem["findings"] {
  const root = harnessItem.target.root;
  if (operation === "remove") return [{ item: "mcp_entry", path: `${root}/mcp.json`, owner: "unknown", state: "absent" }];
  return [
    { item: "mcp_entry", path: `${root}/mcp.json`, owner: "gbrain-dock", state: "managed" },
    ...(harnessItem.verification === "mcp_only" ? [] : [{ item: "recall_extension", path: `${root}/extensions/gbrain-memory.ts`, owner: "gbrain-dock" as const, state: "managed" as const }]),
  ];
}

function harnessMethods(state: MockState): Pick<EngineAdapter, "listHarnesses" | "planHarness" | "applyHarness"> {
  // The tool's own entry a mock replace took over: Restore brings the notice back
  const replacedOtherBrains = new Map<HarnessItem, NonNullable<HarnessItem["otherBrain"]>>();
  const planFor = (req: HarnessPlanRequest) => buildMockPlan(findHarness(state, req.harness, req.targetId), req, state.settings.port);
  return {
    async listHarnesses() {
      return state.harnesses.map((h, i) => ({ ...h, live: (["connected", "missing", "broken"] as const)[i % 3], findings: h.findings.map((f) => ({ ...f })) }));
    },
    async planHarness(req: HarnessPlanRequest) {
      return describePlan(planFor(req));
    },
    async applyHarness(req: HarnessApplyRequest) {
      if (!req.confirmed) throw new Error(m("store.14"));
      const plan = planFor(req);
      const harnessItem = findHarness(state, req.harness, req.targetId);
      const appliedSteps = plan.steps.filter((s) => s.op !== "skip").length;
      const isRemove = req.operation === "remove";
      const ownEntry = replacedOtherBrains.get(harnessItem);
      const isRestore = isRemove && ownEntry !== undefined;
      if (req.operation === "replace" && harnessItem.otherBrain) {
        replacedOtherBrains.set(harnessItem, harnessItem.otherBrain);
        harnessItem.replacedOriginal = { path: harnessItem.otherBrain.path, backup: `~/.gbrain-dock/backups/${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-101500/${harnessItem.target.harness}/${harnessItem.target.id}/mcp.json`, isBackupPresent: true };
      }
      if (req.operation === "replace" || isRestore) {
        harnessItem.otherBrain = isRestore ? ownEntry : null;
        harnessItem.canReplaceOwnEntry = isRestore;
      }
      if (isRestore) {
        harnessItem.replacedOriginal = null;
        replacedOtherBrains.delete(harnessItem);
      }
      harnessItem.connection = isRestore ? "user" : isRemove ? "not_connected" : "gbrain-dock";
      harnessItem.findings = isRestore ? [{ item: "mcp_entry", path: harnessItem.findings[0]?.path ?? `${harnessItem.target.root}/mcp.json`, owner: "user", state: "foreign" }] : appliedFindings(harnessItem, req.operation);
      harnessItem.notes = [isRemove ? m("store.15") : m("store.16")];
      // Like the engine: applying or removing one named profile records the user's on/off choice.
      harnessItem.optedOut = isRemove;
      harnessItem.isNew = false;
      harnessItem.enabled = !isRemove && hasDockConnection(harnessItem.findings);
      pushLog(state, "info", "harness", `Applied ${req.operation} on ${harnessItem.target.label} (${appliedSteps} steps)`);
      return { item: { ...harnessItem, findings: [...harnessItem.findings] }, appliedSteps };
    },
  };
}

function folderMethods(state: MockState): Pick<EngineAdapter, "listFolders" | "addFolder" | "removeFolder" | "ingestFolder" | "openFolder"> {
  const listFolders = async () => structuredClone(state.folders);
  const isNamed = (folder: DocsFolderEntry, path: string) => folder.path === path || folder.folders.some((sub) => sub.path === path);
  return {
    listFolders,
    async addFolder(path, options) {
      const clean = path.trim();
      if (!clean) throw new Error(m("store.17"));
      // Same question as the engine: a hidden folder under the home folder holds a tool's or GBrain's own data
      if (!options?.hasConfirmedInternalFolder && /\/\.[^/]/.test(clean.replace(/\\/g, "/"))) throw Object.assign(new Error(m("docs-folders.internalFolder")), { code: "confirm_internal" });
      if (state.folders.some((f) => f.path.toLowerCase() === clean.toLowerCase())) throw new Error(m("store.18"));
      const now = new Date().toISOString();
      const wildcard = clean.replace(/\\/g, "/").split("/").includes("*");
      const folders = (wildcard ? ["main", "feature-a"].map((name) => clean.replace("*", name)) : [clean]).map((sub) => ({ path: sub, docCount: 12, lastIndexedAt: now, status: "idle" as const }));
      state.folders.push({ path: clean, source: "common", extensions: [".md"], wildcard, isDefault: false, docCount: folders.length * 12, lastIndexedAt: now, status: "idle", folders });
      pushLog(state, "info", "ingest", `Added docs folder: ${clean} (${folders.length * 12} docs indexed)`);
      return listFolders();
    },
    async removeFolder(path) {
      state.folders = state.folders.filter((f) => f.path !== path);
      pushLog(state, "info", "ingest", `Removed docs folder: ${path}`);
      return listFolders();
    },
    async ingestFolder(path) {
      const now = new Date().toISOString();
      state.folders = state.folders.map((f) => {
        if (path && !isNamed(f, path)) return f;
        const folders = f.folders.map((sub) => (!path || f.path === path || sub.path === path ? { ...sub, docCount: (sub.docCount ?? 0) + 3, lastIndexedAt: now, status: "idle" as const } : sub));
        return { ...f, folders, docCount: folders.reduce((sum, sub) => sum + (sub.docCount ?? 0), 0), lastIndexedAt: now, status: "idle" };
      });
      pushLog(state, "info", "ingest", `Re-indexed ${path ?? "all folders"}`);
      return listFolders();
    },
    async openFolder(path) {
      if (!state.folders.some((f) => isNamed(f, path))) throw new Error(m("store.19"));
      pushLog(state, "info", "ingest", `Opened ${path} (mock: no window)`);
      return { opened: path };
    },
  };
}

function captureMethods(state: MockState): Pick<EngineAdapter, "getCapture" | "getWorklogs" | "updateCapture" | "runSummarize" | "getWorklog"> {
  const getCapture = async (opts?: { worklogs?: boolean }) => ({
    ...state.capture,
    scheduleDays: [...state.capture.scheduleDays],
    scheduleTimes: [...state.capture.scheduleTimes],
    lastSummarize: state.capture.lastSummarize ? { ...state.capture.lastSummarize, issues: [...state.capture.lastSummarize.issues] } : null,
    worklogs: opts?.worklogs === false ? [] : [...state.capture.worklogs],
  });
  return {
    getCapture,
    getWorklogs: async (opts) => ({ items: state.capture.worklogs.slice(opts?.offset ?? 0, opts?.limit === undefined ? undefined : (opts.offset ?? 0) + opts.limit), total: state.capture.worklogs.length }),
    async runSummarize() {
      pushLog(state, "info", "capture", "Summarize run requested");
      return getCapture();
    },
    async updateCapture(patch) {
      const { recall, autoSave, ...rest } = patch;
      if (typeof autoSave === "boolean") state.capture.autoSave = { ...state.capture.autoSave, isOn: autoSave };
      state.capture = { ...state.capture, ...rest, recall: recall ? applyRecallPatch(state.capture.recall, recall) : state.capture.recall };
      const { sessions, maskSecrets, schedule } = state.capture;
      pushLog(state, "info", "capture", `Updated capture settings (sessions=${sessions}, maskSecrets=${maskSecrets}, schedule=${schedule})`);
      return getCapture();
    },
    async getWorklog(date, id) {
      const worklog = state.capture.worklogs.find((entry) => entry.date === date && entry.id === id);
      if (!worklog) throw new Error(`${m("store.20", { date, id })}`);
      const markdown = [`# ${worklog.title}`, "", `${m("store.21", { sessionCount: worklog.sessionCount, join: worklog.tools.join(", ") })}`, "", worklog.summary, ""].join("\n");
      return { date, id, markdown };
    },
  };
}

function settingsMethods(state: MockState): Pick<EngineAdapter, "getSettings" | "saveSettings"> {
  const { settings } = state;
  const getSettings = async () => ({ ...settings });
  return {
    getSettings,
    async saveSettings(patch: SettingsPatch) {
      if (patch.port !== undefined) {
        if (patch.port < 1024 || patch.port > 65535) throw new Error(m("store.22"));
        settings.port = patch.port;
      }
      if (patch.uiPort !== undefined) {
        if (patch.uiPort < 1024 || patch.uiPort > 65535) throw new Error(m("store.23"));
        settings.uiPort = patch.uiPort;
      }
      Object.assign(settings, { autoStart: patch.autoStart ?? settings.autoStart, motion: patch.motion ?? settings.motion });
      if (patch.language !== undefined) {
        settings.language = patch.language;
        setLanguage(patch.language);
        const { harnesses, folders, updateState } = seedMockData();
        Object.assign(state, { harnesses, folders });
        state.updateState.releaseNotes = updateState.releaseNotes;
      }
      if (patch.externalChecks !== undefined) settings.externalChecks = patch.externalChecks;
      if (patch.agentGuide !== undefined) settings.agentGuide = patch.agentGuide;
      if (patch.updateSource !== undefined) settings.updateSource = patch.updateSource ? patch.updateSource.trim() : null;
      if (patch.updateToken !== undefined) settings.hasUpdateToken = !!patch.updateToken;
      if (patch.ai?.summarize) Object.assign(settings.ai.summarize, patch.ai.summarize);
      if (patch.network) settings.network = { ...settings.network, ...patch.network };
      pushLog(state, "info", "settings", "Settings saved (secrets redacted)");
      return getSettings();
    },
  };
}

/** Stateful in-memory mock adapter so UI flows work without touching real user files or gbrain. */
export function createMockAdapter(opts: { now?: () => number; firstRun?: boolean } = {}): EngineAdapter {
  const state = createMockState(opts.firstRun);
  const flowHost = {
    hasApiKey: () => !!state.storedApiKey,
    failStep: () => (state.storedApiKey?.includes("fail") ? ("ollama-model" as const) : null),
    isServerRunning: () => state.serverState === "running",
    onFlowDone() {
      state.onboardingCompleted = true;
      if (state.serverState !== "running") Object.assign(state, { serverState: "running", pid: 18420, startedAt: Date.now() });
      pushLog(state, "info", "setup", "Install flow finished");
    },
  };
  const setup = mockSetupAndBrains(!!opts.firstRun, harnessMethods(state).listHarnesses);
  const server = serverMethods(state, setup.listBrains);
  return {
    ...setup, ...mockFirstSetupMethods(), ...mockDatabaseMethods(), ...mockRecommendedMethods(), ...mockLegacyNoticeMethods(state.harnesses, !!opts.firstRun), ...server,
    ...mockOpsMethods({
      serverLogs: () => [...state.logs],
      log: (level, source, message) => pushLog(state, level, source, message),
      isOllamaRunning: () => state.ollamaRunning,
      setOllamaRunning: (running) => void (state.ollamaRunning = running),
      stopServer: () => Object.assign(state, { serverState: "stopped", pid: null }),
      status: server.getStatus,
    }),
    ...onboardingMethods(state),
    ...mockFlowMethods(flowHost, opts.now),
    ...harnessMethods(state),
    ...withMockDiscover(folderMethods(state)),
    ...captureMethods(state),
    ...mockUpdateMethods(state),
    // The preview is a normal install: no management connection, so no server menu.
    adminRequest: async () => ({ enabled: false, url: null }),
    ...mockGbrainUpdateMethods((level, source, message) => pushLog(state, level, source, message)),
    ...settingsMethods(state),
    ...mockLlmMethods(state),
    ...mockStorageMethods(),
    ...mockSettingsResetMethods(),
    ...mockViewMethods(opts.now),
  };
}
