// Mock log view and maintenance progress for the dev server (--mock).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LogEntryView } from "../../logs/merge.ts";
import { actionFor, explainFailure } from "../../core/failure-reason.ts";
import { m } from "../../core/i18n.ts";
import { WORKLOG_FAILURE_PREFIX } from "../../maintenance/worklog.ts";
import { LEVEL_ORDER, type LogLevel } from "../../logs/parse.ts";
import { ZipWriter } from "../../logs/zip.ts";
import type { MaintenanceProgress } from "../types.ts";
import type { LogViewMethods } from "../types-logs.ts";
import { mockCleanupSessions, mockKeepSession, mockRestoreSessionCleanup, mockSessionCleanupPlan, mockSessions } from "./store-sessions.ts";

const MINUTE = 60_000;

function entries(now: number): LogEntryView[] {
  const at = (minutesAgo: number) => new Date(now - minutesAgo * MINUTE).toISOString();
  const rows: [number, LogLevel, string, string | null, string][] = [
    [1, "INFO", "app", "api", "GET /maintenance/progress -> ok"],
    [2, "INFO", "gbrain", "app", "gbrain server healthy on 127.0.0.1:3131"],
    [4, "WARN", "app", "api", "POST /folders/ingest -> already_running: a maintenance run is still running"],
    [9, "INFO", "maintenance", "gbrain", "embed --stale\nembedded 3 chunks, 0 errors"],
    [15, "ERROR", "gbrain", "app", "gbrain server failed 3 health checks; restarting"],
    [16, "INFO", "ollama", "ollama", 'level=INFO msg="model loaded" model=embeddinggemma'],
    [30, "INFO", "window", "window", "opened with WebView2"],
    [60, "INFO", "update", "update", "waiting for the old process to exit"],
    [61, "ERROR", "update", "update", "new version not healthy: timeout"],
    [120, "INFO", "app", "supervisor", "pid 4242 started; engine API and web UI on 127.0.0.1:3132"],
  ];
  return rows.map(([ago, level, source, tag, message]) => ({ ts: at(ago), level, source, tag, message }));
}

async function mockZip(): Promise<ArrayBuffer> {
  const dir = mkdtempSync(join(tmpdir(), "mock-zip-"));
  try {
    const path = join(dir, "mock.zip");
    const zip = new ZipWriter(path);
    zip.add("README.txt", "Mock log export.\n");
    zip.add("merged.log", `${entries(Date.now()).map((entry) => `${entry.ts} ${entry.level} ${entry.source} ${entry.message}`).join("\n")}\n`);
    zip.finish();
    return await Bun.file(path).arrayBuffer();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function progress(now: number): MaintenanceProgress {
  const startedAt = new Date(now - 90_000).toISOString();
  const finishedAt = new Date(now - 30_000).toISOString();
  return {
    isRunning: false,
    run: {
      trigger: "schedule",
      startedAt,
      finishedAt,
      steps: [
        { name: "import", result: "ok", seconds: 9, detail: "3 folders, 4 changed documents" },
        { name: "embed", result: "ok", seconds: 21, detail: "12 embeddings" },
        { name: "summarize", result: "1 failed", seconds: 60, detail: "2 summaries, 5 unchanged, 0 cleaned" },
      ],
      issues: [`${WORKLOG_FAILURE_PREFIX()}Deploy failure check: ${explainFailure("HTTP 429").text}`],
      planned: ["import", "embed", "summarize"],
      summarize: {
        provider: "openai",
        model: "gpt-5-mini",
        phase: "done",
        startedAt,
        total: 8,
        done: 8,
        summarized: 2,
        unchanged: 5,
        failed: 1,
        givenUp: 1,
        fallbackUsed: 1,
        stoppedBy: { kind: "rate_limit", message: explainFailure("HTTP 429").text, action: actionFor("server") },
        current: null,
        failures: [{ title: "Deploy failure check", reason: "HTTP 429 rate limited", kind: "server", sessionId: "a1", stamp: "s1", text: explainFailure("HTTP 429 rate limited").text, hint: explainFailure("HTTP 429 rate limited").hint }],
        created: [
          { date: "2026-12-03", id: "b2", title: "Login improvements" },
          { date: "2026-12-04", id: "c3", title: "Settings screen cleanup" },
        ],
        pruned: 0,
      },
    },
    stages: [
      { id: "import", label: m("progress.import"), state: "done", detail: m("progress.folders", { done: 3, total: 3 }) },
      { id: "embed", label: m("progress.embed"), state: "done", detail: null },
      { id: "summarize", label: m("progress.summarize"), state: "failed", detail: m("progress.sessionsFailed", { done: 8, total: 8, failed: 1 }) },
      { id: "retention", label: m("progress.retention"), state: "skipped", detail: m("progress.noRetention") },
    ],
  };
}

export function mockLogMethods(): LogViewMethods {
  return {
    async getMergedLogs(params) {
      const all = entries(Date.now());
      const sources = (params.sources ?? "").split(",").filter(Boolean);
      const min = LEVEL_ORDER[(params.level?.toUpperCase() as LogLevel) ?? "DEBUG"] ?? 0;
      const words = (params.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const hits = all.filter((entry) => (!sources.length || sources.includes(entry.source)) && LEVEL_ORDER[entry.level] >= min && words.every((word) => `${entry.message} ${entry.tag ?? ""}`.toLowerCase().includes(word)));
      const ordered = params.order === "asc" ? [...hits].reverse() : hits;
      const start = Number(params.cursor) || 0;
      const limit = Number(params.limit) || 100;
      const page = ordered.slice(start, start + limit);
      return { entries: page, next: start + limit < ordered.length ? String(start + limit) : null, scanned: page.length, isScanLimited: false };
    },
    async getLogFiles() {
      const now = new Date().toISOString();
      const file = (name: string, size: number) => ({ name, size, modifiedAt: now });
      return {
        dir: "C:\\Users\\me\\.gbrain-dock\\logs",
        sources: [
          { id: "app", label: "GBrain-Dock", about: m("logs.app.about"), files: [file("gbrain-dock.log", 48_000)] },
          { id: "gbrain", label: m("logs.gbrain.label"), about: m("logs.gbrain.about"), files: [file("gbrain-server.log", 2_300_000), file("gbrain-server.log.1", 5_242_880)] },
          { id: "maintenance", label: m("logs.maintenance.label"), about: m("logs.maintenance.about"), files: [file("maintenance.log", 120_000)] },
          { id: "ollama", label: "Ollama", about: m("logs.ollama.about"), files: [file("ollama.log", 3_900_000)] },
          { id: "window", label: m("logs.window.label"), about: m("logs.window.about"), files: [file("ui-window.log", 1200)] },
          { id: "update", label: m("logs.update.label"), about: m("logs.update.about"), files: [] },
        ],
        other: [],
      };
    },
    openLogsFolder: async () => ({ opened: "C:\\Users\\me\\.gbrain-dock\\logs" }),
    async getLogProblem() {
      return { lastErrorAt: new Date(Date.now() - 15 * MINUTE).toISOString() };
    },
    async exportLogs() {
      return { filename: "gbrain-dock-logs-mock.zip", body: new Response(await mockZip()).body! };
    },
    getMaintenanceProgress: async () => progress(Date.now()),
    runMaintenance: async () => ({ started: true }),
    cancelMaintenance: async () => ({ cancelled: true }),
    retrySummaryFailures: async () => progress(Date.now()).run!,
    getSessions: async (params) => mockSessions(params),
    getSessionCleanupPlan: async () => mockSessionCleanupPlan(),
    keepSession: async (sessionId) => mockKeepSession(sessionId),
    cleanupSessions: async () => mockCleanupSessions(),
    restoreSessionCleanup: async () => mockRestoreSessionCleanup(),
  };
}
