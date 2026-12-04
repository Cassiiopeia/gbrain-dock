// Seed data for the mock adapter; every adapter gets its own copy.

import { DEFAULT_CONFIG } from "../../core/config.ts";
import { maskSecret } from "../../core/redact.ts";
import { VERSION } from "../../version.ts";
import { hasDockConnection } from "../../harness/choices.ts";
import type { CaptureState, DocsFolderEntry, HarnessItem, OnboardingState, SettingsView, UpdateState } from "../types.ts";

/** API key a fresh mock starts with. */
export const SEED_API_KEY = "sk-mock-configured";

const ONBOARDING: OnboardingState = {
  completed: true,
  hasApiKey: true,
  apiKeyMasked: maskSecret(SEED_API_KEY),
  checks: [
    { id: "bun", label: "Bun 런타임", ok: true, detail: "내장 런타임 준비됨" },
    { id: "gbrain", label: "gbrain 엔진", ok: true, detail: DEFAULT_CONFIG.gbrain.pinnedRef },
    { id: "ollama", label: "Ollama 로컬 서비스", ok: true, detail: "http://127.0.0.1:11434 실행 중" },
    { id: "embed", label: "임베딩 모델 (bge-m3)", ok: true, detail: "1024차원 모델 준비됨" },
    { id: "apikey", label: "사내 AI API Key", ok: true, detail: "인증 확인됨" },
  ],
  installSteps: [
    { id: "dirs", label: "데이터 폴더 초기화 (~/.gbrain-dock)", status: "done", detail: "완료" },
    { id: "ollama", label: "Ollama 및 bge-m3 모델 확인", status: "done", detail: "완료" },
    { id: "token", label: "로컬 MCP 토큰 발급", status: "done", detail: "완료" },
    { id: "serve", label: "gbrain 서버 시작", status: "done", detail: "127.0.0.1:3131" },
  ],
  autoStart: true,
};

/** Seed harness rows; enabled is derived from the findings like the real adapter does. */
type HarnessSeed = Omit<HarnessItem, "enabled" | "optedOut" | "isNew"> & { optedOut?: boolean; isNew?: boolean };

const HARNESSES: HarnessSeed[] = [
  {
    target: { harness: "omp", id: "default", label: "omp (~/.omp)", root: "C:\\Users\\hong\\.omp" },
    connection: "gbrain-dock",
    verification: "verified",
    notes: ["MCP 엔트리 및 자동 회상 확장 연결됨"],
    findings: [
      { item: "mcp_entry", path: "~/.omp/agent/mcp.json", owner: "gbrain-dock", state: "managed" },
      { item: "recall_extension", path: "~/.omp/agent/extensions/gbrain-memory.ts", owner: "gbrain-dock", state: "managed" },
      { item: "instructions_block", path: "~/.omp/agent/AGENTS.md", owner: "gbrain-dock", state: "managed" },
    ],
  },
  {
    target: { harness: "omp", id: "omp-work", label: "omp-work (~/.omp-work)", root: "C:\\Users\\hong\\.omp-work" },
    connection: "user",
    verification: "verified",
    notes: ["사용자가 직접 작성한 gbrain 확장이 감지됨 (pgb는 건드리지 않음)"],
    findings: [
      { item: "mcp_entry", path: "~/.omp-work/agent/mcp.json", owner: "user", state: "foreign" },
      { item: "recall_extension", path: "~/.omp-work/agent/extensions/gbrain-recall.ts", owner: "user", state: "foreign" },
    ],
  },
  {
    target: { harness: "omp", id: "omp-lab", label: "omp-lab (~/.omp-lab)", root: "C:\\Users\\hong\\.omp-lab" },
    connection: "not_connected",
    verification: "verified",
    notes: ["사용자가 연결을 끈 프로필 (자동 연결 안 함)"],
    optedOut: true,
    findings: [{ item: "mcp_entry", path: "~/.omp-lab/agent/mcp.json", owner: "unknown", state: "absent" }],
  },
  {
    target: { harness: "pi", id: "default", label: "pi (~/.pi)", root: "C:\\Users\\hong\\.pi" },
    connection: "modified",
    verification: "verified",
    notes: ["pgb가 작성한 설정 이후 사용자가 수동 편집함 (자동 덮어쓰기 보호)"],
    findings: [
      { item: "mcp_entry", path: "~/.pi/agent/mcp.json", owner: "gbrain-dock", state: "managed" },
      { item: "instructions_block", path: "~/.pi/agent/AGENTS.md", owner: "user", state: "modified", detail: "직접 편집된 블록" },
    ],
  },
  {
    target: { harness: "claude-code", id: "default", label: "Claude Code (~/.claude)", root: "C:\\Users\\hong\\.claude" },
    connection: "official",
    verification: "verified",
    notes: ["gbrain 공식 setup으로 연결됨"],
    findings: [
      { item: "mcp_entry", path: "~/.claude.json", owner: "gbrain", state: "official" },
      { item: "hooks", path: "~/.claude/settings.json", owner: "gbrain", state: "official" },
    ],
  },
  {
    target: { harness: "claude-code", id: ".claude-work", label: "Claude Code (.claude-work)", root: "C:\\Users\\hong\\.claude-work" },
    connection: "not_connected",
    verification: "verified",
    notes: ["새로 발견된 보조 프로필"],
    isNew: true,
    findings: [{ item: "mcp_entry", path: "~/.claude-work/settings.json", owner: "unknown", state: "absent" }],
  },
  {
    target: { harness: "codex", id: "default", label: "Codex (~/.codex)", root: "C:\\Users\\hong\\.codex" },
    connection: "not_connected",
    verification: "mcp_only",
    notes: ["MCP 엔트리만 지원"],
    findings: [{ item: "mcp_entry", path: "~/.codex/config.toml", owner: "unknown", state: "absent" }],
  },
  {
    target: { harness: "cursor", id: "default", label: "Cursor (~/.cursor)", root: "C:\\Users\\hong\\.cursor" },
    connection: "gbrain-dock",
    verification: "unverified",
    notes: ["MCP 및 rules 파일 연결됨"],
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
    error: "D:\\repo-worktree\\feature-b\\docs: import: 종료 코드 1 (로그 확인)",
    folders: [
      { path: "D:\\repo-worktree\\feature-a\\docs", docCount: 97, lastIndexedAt: "2026-12-03T09:15:00+09:00", status: "idle" },
      { path: "D:\\repo-worktree\\feature-b\\docs", docCount: 45, lastIndexedAt: "2026-12-02T17:20:00+09:00", status: "error", error: "import: 종료 코드 1 (로그 확인)" },
    ],
  },
];

const CAPTURE: CaptureState = {
  sessions: DEFAULT_CONFIG.capture.sessions,
  maskSecrets: DEFAULT_CONFIG.capture.maskSecrets,
  schedule: "daily",
  scheduleTime: "18:30",
  worklogs: [
    {
      id: "wl-2026-12-03",
      date: "2026-12-03",
      title: "2026-12-03 업무 요약",
      sessionCount: 6,
      tools: ["omp", "claude-code"],
      summary: "gbrain 트레이/로컬 UI 아키텍처 설계, CSRF 토큰 검증 로직 검토, 사내 Ollama bge-m3 임베딩 지연 시간 점검.",
    },
    {
      id: "wl-2026-12-02",
      date: "2026-12-02",
      title: "2026-12-02 업무 요약",
      sessionCount: 9,
      tools: ["omp", "pi", "cursor"],
      summary: "하네스 executor 영수증 검증 보완 및 Claude Code 보조 프로필(.claude-work) 탐지 테스트 완료.",
    },
    {
      id: "wl-2026-12-01",
      date: "2026-12-01",
      title: "2026-12-01 업무 요약",
      sessionCount: 4,
      tools: ["omp"],
      summary: "사내 API 키 마스킹 규칙(redact.ts) 회귀 테스트 추가 및 문서 폴더 색인 스케줄러 정리.",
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
  hasUpdate: true,
  auto: DEFAULT_CONFIG.update.auto,
  channel: "stable",
  source: "https://github.com/example/gbrain-dock/releases",
  lastCheckedAt: "2026-12-03T09:00:00+09:00",
  status: "idle",
  progressPct: 0,
  releaseNotes: "• 트레이 아이콘 상태 색 표시 개선\n• 하네스 연결 Plan 미리보기 개선\n• 대용량 문서 폴더 증분 색인 속도 2배 향상",
};

/** Log lines a fresh mock starts with: [level, source, message]. */
export const SEED_LOGS: [level: "info" | "warn", source: string, message: string][] = [
  ["info", "gbrain-dock", "gbrain HTTP MCP server listening on 127.0.0.1:3131"],
  ["info", "ollama", "Embedding model bge-m3 ready (1024 dims, GPU)"],
  ["info", "workhorse", "Workhorse API health check passed (38ms)"],
  ["info", "ingest", "Indexed 97 pages from D:\\repo-worktree\\feature-a\\docs"],
  ["warn", "harness", "Detected user-modified instructions in ~/.omp/agent/AGENTS.md"],
];

function toHarnessItem(seed: HarnessSeed): HarnessItem {
  const optedOut = seed.optedOut === true;
  return { ...seed, optedOut, isNew: seed.isNew === true, enabled: !optedOut && hasDockConnection(seed.findings) };
}

export interface MockSeed {
  onboarding: OnboardingState;
  harnesses: HarnessItem[];
  folders: DocsFolderEntry[];
  capture: CaptureState;
  updateState: UpdateState;
  settings: SettingsView;
}

export function seedMockData(): MockSeed {
  const updateState = structuredClone(UPDATE_STATE);
  return {
    onboarding: structuredClone(ONBOARDING),
    harnesses: structuredClone(HARNESSES).map(toHarnessItem),
    folders: structuredClone(FOLDERS),
    capture: structuredClone(CAPTURE),
    updateState,
    settings: {
      port: DEFAULT_CONFIG.port,
      uiPort: DEFAULT_CONFIG.uiPort,
      dataDir: "C:\\Users\\hong\\.gbrain-dock",
      updateSource: updateState.source,
      hasUpdateToken: false,
      hasApiKey: true,
      apiKeyMasked: maskSecret(SEED_API_KEY),
      autoStart: true,
      language: DEFAULT_CONFIG.language,
      network: { proxy: null, noProxy: null, verifyTls: true, caFile: null, npmRegistry: null, ollamaReleaseUrl: DEFAULT_CONFIG.ollama.releaseUrl },
      platform: "win32",
    },
  };
}
