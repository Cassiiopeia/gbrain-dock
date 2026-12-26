// Seed data for the mock adapter; every adapter gets its own copy.

import { DEFAULT_CONFIG } from "../../core/config.ts";
import { maskSecret } from "../../core/redact.ts";
import { VERSION } from "../../version.ts";
import { hasDockConnection } from "../../harness/choices.ts";
import { mapRecall, scheduleSettingsPatch } from "../engine-maintenance.ts";
import type { CaptureState, DocsFolderEntry, HarnessItem, OnboardingState, RecallPatch, RecallState, ScheduleSettings, SettingsPatch, SettingsView, UpdateState } from "../types.ts";
import { m } from "../../core/i18n.ts";

/** API key a fresh mock starts with. */
export const SEED_API_KEY = "sk-mock-configured";

const ONBOARDING: OnboardingState = {
  completed: true,
  hasApiKey: true,
  apiKeyMasked: maskSecret(SEED_API_KEY),
  checks: [
    { id: "bun", get label() { return m("store-fixtures.01"); }, ok: true, get detail() { return m("store-fixtures.02"); } },
    { id: "gbrain", get label() { return m("store-fixtures.03"); }, ok: true, detail: DEFAULT_CONFIG.gbrain.pinnedRef },
    { id: "ollama", get label() { return m("store-fixtures.04"); }, ok: true, get detail() { return m("store-fixtures.05"); } },
    { id: "embed", get label() { return m("store-fixtures.06"); }, ok: true, get detail() { return m("store-fixtures.07"); } },
    { id: "apikey", get label() { return m("store-fixtures.08"); }, ok: true, get detail() { return m("store-fixtures.09"); } },
  ],
  installSteps: [
    { id: "dirs", get label() { return m("store-fixtures.10"); }, status: "done", get detail() { return m("store-fixtures.11"); } },
    { id: "ollama", get label() { return m("store-fixtures.12"); }, status: "done", get detail() { return m("store-fixtures.11"); } },
    { id: "token", get label() { return m("store-fixtures.13"); }, status: "done", get detail() { return m("store-fixtures.11"); } },
    { id: "serve", get label() { return m("store-fixtures.14"); }, status: "done", detail: "127.0.0.1:3131" },
  ],
  autoStart: true,
};

/** Seed harness rows; enabled is derived from the findings like the real adapter does. */
type HarnessSeed = Omit<HarnessItem, "enabled" | "optedOut" | "isNew" | "otherBrain" | "canReplaceOwnEntry" | "replacedOriginal"> & { optedOut?: boolean; isNew?: boolean; otherBrain?: HarnessItem["otherBrain"]; canReplaceOwnEntry?: boolean };

const HARNESSES: HarnessSeed[] = [
  {
    target: { harness: "omp", id: "default", label: "omp (~/.omp)", root: "C:\\Users\\me\\.omp" },
    connection: "gbrain-dock",
    verification: "verified",
    get notes() { return [m("store-fixtures.15")]; },
    findings: [
      { item: "mcp_entry", path: "~/.omp/agent/mcp.json", owner: "gbrain-dock", state: "managed" },
      { item: "recall_extension", path: "~/.omp/agent/extensions/gbrain-memory.ts", owner: "gbrain-dock", state: "managed" },
      { item: "instructions_block", path: "~/.omp/agent/AGENTS.md", owner: "gbrain-dock", state: "managed" },
    ],
  },
  {
    target: { harness: "omp", id: "omp-work", label: "omp-work (~/.omp-work)", root: "C:\\Users\\me\\.omp-work" },
    connection: "user",
    verification: "verified",
    get notes() { return [m("store-fixtures.16")]; },
    findings: [
      { item: "mcp_entry", path: "~/.omp-work/agent/mcp.json", owner: "user", state: "foreign" },
      { item: "recall_extension", path: "~/.omp-work/agent/extensions/gbrain-recall.ts", owner: "user", state: "foreign" },
    ],
  },
  {
    target: { harness: "omp", id: "omp-lab", label: "omp-lab (~/.omp-lab)", root: "C:\\Users\\me\\.omp-lab" },
    connection: "not_connected",
    verification: "verified",
    get notes() { return [m("store-fixtures.17")]; },
    optedOut: true,
    findings: [{ item: "mcp_entry", path: "~/.omp-lab/agent/mcp.json", owner: "unknown", state: "absent" }],
  },
  {
    target: { harness: "pi", id: "default", label: "pi (~/.pi)", root: "C:\\Users\\me\\.pi" },
    connection: "modified",
    verification: "verified",
    get notes() { return [m("store-fixtures.18")]; },
    findings: [
      { item: "mcp_entry", path: "~/.pi/agent/mcp.json", owner: "gbrain-dock", state: "managed" },
      { item: "instructions_block", path: "~/.pi/agent/AGENTS.md", owner: "user", state: "modified", get detail() { return m("store-fixtures.19"); } },
    ],
  },
  {
    target: { harness: "claude-code", id: "default", label: "Claude Code (~/.claude)", root: "C:\\Users\\me\\.claude" },
    connection: "official",
    verification: "verified",
    get notes() { return [m("store-fixtures.20")]; },
    otherBrain: { kind: "program", host: null, port: null, command: "gbrain serve", path: "C:\\Users\\me\\.claude.json", dockPort: 3131 },
    canReplaceOwnEntry: true,
    findings: [
      { item: "mcp_entry", path: "~/.claude.json", owner: "gbrain", state: "official" },
      { item: "hooks", path: "~/.claude/settings.json", owner: "gbrain", state: "official" },
    ],
  },
  {
    target: { harness: "claude-code", id: ".claude-work", label: "Claude Code (.claude-work)", root: "C:\\Users\\me\\.claude-work" },
    connection: "not_connected",
    verification: "verified",
    get notes() { return [m("store-fixtures.21")]; },
    isNew: true,
    findings: [{ item: "mcp_entry", path: "~/.claude-work/settings.json", owner: "unknown", state: "absent" }],
  },
  {
    target: { harness: "codex", id: "default", label: "Codex (~/.codex)", root: "C:\\Users\\me\\.codex" },
    connection: "not_connected",
    verification: "mcp_only",
    get notes() { return [m("store-fixtures.22")]; },
    findings: [{ item: "mcp_entry", path: "~/.codex/config.toml", owner: "unknown", state: "absent" }],
  },
  {
    target: { harness: "cursor", id: "default", label: "Cursor (~/.cursor)", root: "C:\\Users\\me\\.cursor" },
    connection: "gbrain-dock",
    verification: "unverified",
    get notes() { return [m("store-fixtures.23")]; },
    findings: [
      { item: "mcp_entry", path: "~/.cursor/mcp.json", owner: "gbrain-dock", state: "managed" },
      { item: "rules_file", path: "~/.cursor/rules/gbrain.mdc", owner: "gbrain-dock", state: "managed" },
    ],
  },
];

const FOLDERS: DocsFolderEntry[] = [
  {
    path: "C:\\Users\\me\\gbrain",
    source: "common",
    extensions: [".md"],
    wildcard: false,
    isDefault: true,
    docCount: 38,
    lastIndexedAt: "2026-12-03T08:40:00+09:00",
    status: "idle",
    folders: [{ path: "C:\\Users\\me\\gbrain", docCount: 38, lastIndexedAt: "2026-12-03T08:40:00+09:00", status: "idle" }],
  },
  {
    path: "D:\\repo-worktree\\*\\docs",
    source: "common",
    extensions: [".md"],
    wildcard: true,
    isDefault: false,
    docCount: 142,
    lastIndexedAt: "2026-12-03T09:15:00+09:00",
    status: "error",
    get error() { return m("store-fixtures.24"); },
    folders: [
      { path: "D:\\repo-worktree\\feature-a\\docs", docCount: 97, lastIndexedAt: "2026-12-03T09:15:00+09:00", status: "idle" },
      { path: "D:\\repo-worktree\\feature-b\\docs", docCount: 45, lastIndexedAt: "2026-12-02T17:20:00+09:00", status: "error", get error() { return m("store-fixtures.25"); } },
    ],
  },
];

const CAPTURE: CaptureState = {
  sessions: DEFAULT_CONFIG.capture.sessions,
  maskSecrets: DEFAULT_CONFIG.capture.maskSecrets,
  shouldSkipNonConversations: DEFAULT_CONFIG.capture.shouldSkipNonConversations,
  autoSave: { isOn: true, lastSavedAt: null, failure: null, hasConnectedTool: true, tools: ["Claude Code (.claude)", "Codex (.codex)"], toolsWithOwnHooks: [] },
  recall: mapRecall(DEFAULT_CONFIG.recall),
  schedule: "daily",
  scheduleTime: "12:00",
  scheduleDays: ["mon", "tue", "wed", "thu", "fri"],
  scheduleTimes: ["12:00", "17:20"],
  nextRunAt: null,
  summarizeEveryMinutes: 60,
  summarizeRunning: false,
  lastSummarize: null,
  worklogs: [
    {
      id: "wl-2026-12-03",
      date: "2026-12-03",
      get title() { return m("store-fixtures.26"); },
      sessionCount: 6,
      tools: ["omp", "claude-code"],
      get summary() { return m("store-fixtures.27"); },
    },
    {
      id: "wl-2026-12-02",
      date: "2026-12-02",
      get title() { return m("store-fixtures.28"); },
      sessionCount: 9,
      tools: ["omp", "pi", "cursor"],
      get summary() { return m("store-fixtures.29"); },
    },
    {
      id: "wl-2026-12-01",
      date: "2026-12-01",
      get title() { return m("store-fixtures.30"); },
      sessionCount: 4,
      tools: ["omp"],
      get summary() { return m("store-fixtures.31"); },
    },
  ],
};

export function nextMockVersion(version: string, suffix = ""): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  const base = match ? `${match[1]}.${match[2]}.${Number(match[3]) + 1}` : version;
  return suffix ? `${base}-${suffix}` : base;
}

const UPDATE_STATE: UpdateState = {
  currentVersion: VERSION,
  latestVersion: nextMockVersion(VERSION),
  rollbackVersion: "",
  hasUpdate: true,
  auto: DEFAULT_CONFIG.update.auto,
  channel: "stable",
  source: "https://github.com/example/gbrain-dock/releases",
  lastCheckedAt: "2026-12-03T09:00:00+09:00",
  status: "idle",
  progressPct: 0,
  get releaseNotes() { return m("store-fixtures.32"); },
};

/** Log lines a fresh mock starts with: [level, source, message]. */
export const SEED_LOGS: [level: "info" | "warn", source: string, message: string][] = [
  ["info", "gbrain-dock", "gbrain HTTP MCP server listening on 127.0.0.1:3131"],
  ["info", "ollama", "Embedding model embeddinggemma ready (768 dims, GPU)"],
  ["info", "llm", "LLM API health check passed (38ms)"],
  ["info", "ingest", "Indexed 97 pages from D:\\repo-worktree\\feature-a\\docs"],
  ["warn", "harness", "Detected user-modified instructions in ~/.omp/agent/AGENTS.md"],
];

function toHarnessItem(seed: HarnessSeed): HarnessItem {
  const optedOut = seed.optedOut === true;
  return { ...seed, optedOut, isNew: seed.isNew === true, otherBrain: seed.otherBrain ?? null, canReplaceOwnEntry: seed.canReplaceOwnEntry === true, replacedOriginal: null, enabled: !optedOut && hasDockConnection(seed.findings) };
}

export interface MockSeed {
  onboarding: OnboardingState;
  harnesses: HarnessItem[];
  folders: DocsFolderEntry[];
  capture: CaptureState;
  updateState: UpdateState;
  settings: SettingsView;
}

/** Texts are getters, read again on each seeding, so a language change can seed them anew.
 *  firstRun: a fresh install without an API key (the key card starts empty). */
export function seedMockData(firstRun = false): MockSeed {
  const updateState = structuredClone(UPDATE_STATE);
  return {
    onboarding: firstRun ? { ...structuredClone(ONBOARDING), completed: false, hasApiKey: false, apiKeyMasked: null } : structuredClone(ONBOARDING),
    harnesses: structuredClone(HARNESSES).map(toHarnessItem),
    folders: structuredClone(FOLDERS),
    capture: { ...structuredClone(CAPTURE), nextRunAt: nextMockRun({ enabled: true, days: CAPTURE.scheduleDays, times: CAPTURE.scheduleTimes }, new Date()) },
    updateState,
    settings: {
      port: DEFAULT_CONFIG.port,
      uiPort: DEFAULT_CONFIG.uiPort,
      updateSource: updateState.source,
      externalChecks: true, agentGuide: false,
      hasUpdateToken: false,
      hasApiKey: true,
      apiKeyMasked: maskSecret(SEED_API_KEY),
      autoStart: true,
      language: DEFAULT_CONFIG.language,
      motion: DEFAULT_CONFIG.motion,
      network: { proxy: null, noProxy: null, verifyTls: true, caFile: null, npmRegistry: null, ollamaReleaseUrl: DEFAULT_CONFIG.ollama.releaseUrl, ollamaUrl: DEFAULT_CONFIG.ollama.url, ollamaRemote: false, gbrainSource: null, bunPath: null, gbrainCliPath: null, ollamaPath: null, ollamaManage: true },
      platform: "win32",
      ai: { summarize: { enabled: DEFAULT_CONFIG.summarize.enabled, retentionDays: DEFAULT_CONFIG.summarize.retentionDays, onStart: DEFAULT_CONFIG.summarize.onStart, everyMinutes: DEFAULT_CONFIG.summarize.everyMinutes, parallel: DEFAULT_CONFIG.summarize.parallel, timeoutSeconds: DEFAULT_CONFIG.summarize.timeoutSeconds } },
      schedule: { enabled: true, days: [...CAPTURE.scheduleDays], times: [...CAPTURE.scheduleTimes] },
    },
  };
}

const DAY_ORDER = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The next scheduled run after `now`: the earliest allowed time on the first allowed day; null when nothing is scheduled. */
function nextMockRun(schedule: ScheduleSettings, now: Date): string | null {
  if (!schedule.enabled || !schedule.days.length || !schedule.times.length) return null;
  const times = [...schedule.times].sort();
  for (let offset = 0; offset < 8; offset++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    if (!schedule.days.includes(DAY_ORDER[day.getDay()])) continue;
    for (const time of times) {
      const [hour, minute] = time.split(":").map(Number);
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
      if (at > now) return at.toISOString();
    }
  }
  return null;
}

/** The automatic-run fields of a settings patch (checked like the engine does); the capture state follows so the screen shows the new schedule. */
/** The recall settings after a change on the screen (isReset: the defaults), as the engine would store them. */
export function applyRecallPatch(current: RecallState, patch: RecallPatch): RecallState {
  const { isReset, ...values } = patch;
  return isReset ? mapRecall(DEFAULT_CONFIG.recall) : { ...current, ...values };
}

export function applyScheduleSettings(settings: SettingsView, capture: CaptureState, patch: SettingsPatch["schedule"]): void {
  const next = scheduleSettingsPatch(patch);
  if (!next) return;
  Object.assign(settings.schedule, next);
  const { enabled, days, times } = settings.schedule;
  capture.scheduleDays = [...days];
  capture.scheduleTimes = [...times];
  capture.scheduleTime = [...times].sort()[0] ?? "";
  capture.schedule = enabled && times.length ? "daily" : "manual";
  capture.nextRunAt = nextMockRun(settings.schedule, new Date());
}
