// Docs folders, the summary schedule and worklogs: config.json plus the engine's maintenance runner and docs state.

import { m } from "../core/i18n.ts";
import { DEFAULT_CONFIG, type AppConfig, type DocsFolder } from "../core/config.ts";
import type { AutoSaveStatus } from "../core/contract-backfill.ts";
import type { DocsFolderStatus, MaintenanceRun, WorklogEntry as EngineWorklogEntry } from "../core/contract.ts";
import { DEFAULT_DOC_EXTENSIONS, docsPathProblem, pathKey } from "../core/docs-folders.ts";
import { redactText } from "../core/redact.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import { UiUnavailableError, type CaptureState, type RecallPatch, type RecallState, type DocsFolderEntry, type DocsSubfolder, type EngineAdapter, type ScheduleSettings, type SummarizeLastRun, type SummarySettings, type SummarySchedule, type WorklogEntry, type WorklogPage } from "./types.ts";

/** Which of paths hold GBrain's or a tool's own data (same order; null for an ordinary folder), asked of the engine that knows the home and state folders. */
export async function internalFolderKinds(calls: EngineCalls, paths: string[]): Promise<(string | null)[]> {
  const answer = await calls.call<{ results: { path: string; internal: string | null }[] }>("POST", "/docs/check", { paths });
  return paths.map((_, index) => answer.results[index]?.internal ?? null);
}

/** UI rows from the engine's per-folder state: a "*" entry sums the folders it expands to. */
export function mapFolderEntries(statuses: DocsFolderStatus[]): DocsFolderEntry[] {
  return statuses.map((entry) => {
    const folders: DocsSubfolder[] = entry.targets.map((target) => ({
      path: target.folder,
      counts: target.counts,
      docCount: target.docCount,
      lastIndexedAt: target.lastIndexedAt,
      status: target.status,
      ...(target.changed ? { changed: true } : {}),
      ...(target.error ? { error: redactText(target.error) } : {}),
      ...(target.isUnreadable ? { isUnreadable: true } : {}),
      ...(target.reason ? { reason: target.reason } : {}),
      ...(target.leftOutPages ? { leftOutPages: target.leftOutPages } : {}),
    }));
    const counts = folders.map((folder) => folder.docCount).filter((count): count is number => count !== null);
    const times = folders.map((folder) => folder.lastIndexedAt).filter((time): time is string => !!time).sort();
    const failed = folders.find((folder) => folder.status === "error");
    const row: DocsFolderEntry = {
      path: entry.path,
      source: entry.source,
      extensions: entry.extensions,
      wildcard: entry.wildcard,
      isDefault: entry.isDefault,
      docCount: counts.length ? counts.reduce((sum, count) => sum + count, 0) : null,
      lastIndexedAt: times.length ? times[times.length - 1] : null,
      status: folders.some((folder) => folder.status === "indexing") ? "indexing" : failed ? "error" : folders.length > 0 && folders.every((folder) => folder.status === "missing") ? "missing" : "idle",
      changedCount: folders.filter((folder) => folder.changed).length,
      folders,
    };
    if (failed?.error) row.error = folders.length > 1 ? `${failed.path}: ${failed.error}` : failed.error;
    else if (row.status === "missing") row.error = folders[0].error;
    if (failed?.isUnreadable) row.isUnreadable = true;
    if (failed?.reason) row.reason = failed.reason;
    if (entry.wildcard && !folders.length) {
      row.status = "missing";
      row.error = m("engine-maintenance.01");
    }
    return row;
  });
}

const ALL_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const HOURLY_TIMES = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`);
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_SUMMARY_TIME = "18:00";

/**
 * The UI's summary schedule is the maintenance schedule (import, embed, summarize):
 * manual = schedule off or summaries off; hourly = a time in every hour; otherwise daily at the first time.
 * The days stay as config.schedule.days (default mon-fri).
 */
export function mapSchedule(schedule: AppConfig["schedule"], summarizeEnabled: boolean): Pick<CaptureState, "schedule" | "scheduleTime"> {
  const times = schedule.times.filter((time) => TIME_PATTERN.test(time)).sort();
  const scheduleTime = times[0] ?? "";
  if (!schedule.enabled || !summarizeEnabled || !times.length) return { schedule: "manual", scheduleTime };
  const hours = new Set(times.map((time) => time.slice(0, 2)));
  return { schedule: hours.size === 24 ? "hourly" : "daily", scheduleTime };
}

/** config.json patch for a UI schedule change; null when there is nothing to write. */
export function schedulePatch(config: AppConfig, patch: { schedule?: SummarySchedule; scheduleTime?: string }): Record<string, unknown> | null {
  if (patch.schedule !== undefined && !["manual", "hourly", "daily"].includes(patch.schedule)) throw new EngineCallError("bad_request", m("engine-maintenance.02"));
  if (patch.scheduleTime !== undefined && !TIME_PATTERN.test(patch.scheduleTime)) throw new EngineCallError("bad_request", m("engine-maintenance.03"));
  if (patch.schedule === undefined && patch.scheduleTime === undefined) return null;
  const current = mapSchedule(config.schedule, config.summarize.enabled);
  const mode = patch.schedule ?? current.schedule;
  const schedule: Record<string, unknown> = {};
  if (mode === "manual") {
    schedule.enabled = false;
    if (patch.scheduleTime !== undefined) schedule.times = [patch.scheduleTime];
    return { schedule };
  }
  schedule.enabled = true;
  if (!config.schedule.days.some((day) => ALL_DAYS.includes(day))) schedule.days = ALL_DAYS;
  if (mode === "hourly") schedule.times = HOURLY_TIMES;
  else if (patch.scheduleTime !== undefined) schedule.times = [patch.scheduleTime];
  else if (current.schedule === "hourly" || !current.scheduleTime) schedule.times = [DEFAULT_SUMMARY_TIME];
  return { schedule, summarize: { enabled: true } };
}

/** The settings screen's summary run values checked like `config` checks summarize.*; null when the patch holds none. */
export function summarySettingsPatch(patch: Partial<SummarySettings> | undefined): Partial<SummarySettings> | null {
  if (!patch) return null;
  const out: Partial<SummarySettings> = {};
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== "boolean") throw new EngineCallError("bad_request", m("engine-maintenance.13"));
    out.enabled = patch.enabled;
  }
  if (patch.onStart !== undefined) {
    if (typeof patch.onStart !== "boolean") throw new EngineCallError("bad_request", m("engine-maintenance.13"));
    out.onStart = patch.onStart;
  }
  if (patch.retentionDays !== undefined) {
    if (!Number.isInteger(patch.retentionDays) || patch.retentionDays < 0) throw new EngineCallError("bad_request", m("engine-maintenance.14"));
    out.retentionDays = patch.retentionDays;
  }
  if (patch.everyMinutes !== undefined) {
    if (!Number.isInteger(patch.everyMinutes) || patch.everyMinutes < 0) throw new EngineCallError("bad_request", m("engine-maintenance.15"));
    out.everyMinutes = patch.everyMinutes;
  }
  if (patch.parallel !== undefined) {
    if (!Number.isInteger(patch.parallel) || patch.parallel < 1 || patch.parallel > 6) throw new EngineCallError("bad_request", m("engine-maintenance.16"));
    out.parallel = patch.parallel;
  }
  if (patch.timeoutSeconds !== undefined) {
    if (!Number.isInteger(patch.timeoutSeconds) || patch.timeoutSeconds < 30 || patch.timeoutSeconds > 7200) throw new EngineCallError("bad_request", m("engine-maintenance.17"));
    out.timeoutSeconds = patch.timeoutSeconds;
  }
  return Object.keys(out).length ? out : null;
}

/** The settings screen's automatic-run values checked like `config` checks schedule.*; null when the patch holds none. */
export function scheduleSettingsPatch(patch: Partial<ScheduleSettings> | undefined): Partial<ScheduleSettings> | null {
  if (!patch) return null;
  const out: Partial<ScheduleSettings> = {};
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== "boolean") throw new EngineCallError("bad_request", m("engine-maintenance.08"));
    out.enabled = patch.enabled;
  }
  if (patch.days !== undefined) {
    if (!Array.isArray(patch.days) || patch.days.some((day) => !ALL_DAYS.includes(day))) throw new EngineCallError("bad_request", m("engine-maintenance.09"));
    out.days = patch.days;
  }
  if (patch.times !== undefined) {
    if (!Array.isArray(patch.times) || patch.times.some((time) => typeof time !== "string" || !TIME_PATTERN.test(time))) throw new EngineCallError("bad_request", m("engine-maintenance.10"));
    out.times = patch.times;
  }
  return Object.keys(out).length ? out : null;
}

/** Worklog pages, newest first; each page summarizes one session. */
export function mapWorklogs(entries: EngineWorklogEntry[]): WorklogEntry[] {
  return [...entries]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((entry) => ({
      id: entry.id,
      date: entry.date,
      title: entry.title,
      sessionCount: 1,
      tools: entry.model ? [entry.model] : [],
      summary: entry.cwd ? `${m("engine-maintenance.04")}${entry.cwd}` : "",
    }));
}

export function folderMethods(calls: EngineCalls): Pick<EngineAdapter, "listFolders" | "addFolder" | "removeFolder" | "ingestFolder" | "openFolder"> {
  async function folders(): Promise<DocsFolderEntry[]> {
    return mapFolderEntries(await calls.call<DocsFolderStatus[]>("GET", "/docs"));
  }

  /** The entry or expanded folder a UI path names; null when it is not registered. */
  async function known(path: string): Promise<string | null> {
    const key = pathKey(path);
    for (const entry of await folders()) {
      if (pathKey(entry.path) === key) return entry.path;
      const folder = entry.folders.find((item) => pathKey(item.path) === key);
      if (folder) return folder.path;
    }
    return null;
  }

  return {
    listFolders: folders,

    async addFolder(path, options) {
      const clean = typeof path === "string" ? path.trim() : "";
      const problem = docsPathProblem(clean);
      if (problem) throw new EngineCallError("bad_request", problem);
      // Engine data and tool folders are allowed only after the user confirmed
      if (!options?.hasConfirmedInternalFolder && (await internalFolderKinds(calls, [clean]))[0]) throw new EngineCallError("confirm_internal", m("docs-folders.internalFolder"));
      const config = await calls.getConfig();
      if (config.docsFolders.some((entry) => pathKey(entry.path) === pathKey(clean))) throw new EngineCallError("bad_request", m("engine-maintenance.05"));
      const entry: DocsFolder = { path: clean, source: config.ingest.source, extensions: [...DEFAULT_DOC_EXTENSIONS] };
      await calls.putConfig({ docsFolders: [...config.docsFolders, entry] });
      return folders();
    },

    async removeFolder(path) {
      const config = await calls.getConfig();
      const key = pathKey(typeof path === "string" ? path : "");
      await calls.putConfig({ docsFolders: config.docsFolders.filter((entry) => pathKey(entry.path) !== key) });
      return folders();
    },

    /** Starts import + embed in the background, for one registered folder (or every changed one without a path). */
    async ingestFolder(path, options) {
      const target = typeof path === "string" ? path.trim() : "";
      const folder = target ? await known(target) : null;
      if (target && !folder) throw new EngineCallError("bad_request", m("engine-maintenance.06"));
      await calls.call<MaintenanceRun>("POST", "/ingest", folder ? { folder } : { isWhenFree: options?.isWhenFree });
      return folders();
    },

    async openFolder(path) {
      const target = typeof path === "string" ? path.trim() : "";
      if (!target) throw new EngineCallError("bad_request", m("engine-maintenance.07"));
      return calls.call<{ opened: string }>("POST", "/docs/open", { path: target });
    },
  };
}

function mapLastSummarize(run: MaintenanceRun | null): SummarizeLastRun | null {
  if (!run) return null;
  const step = run.steps.find((s) => s.name === "summarize");
  if (!step && !run.issues.length) return null;
  return {
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    trigger: run.trigger,
    result: step?.result ?? (run.issues.length ? m("engine-maintenance.11") : m("engine-maintenance.12")),
    detail: step?.detail ? redactText(step.detail) : null,
    issues: run.issues.map((item) => redactText(item)),
  };
}

export function mapRecall(recall: AppConfig["recall"]): RecallState {
  return { mode: recall.enabled ? recall.mode : "off", timeoutSeconds: Math.round(recall.timeoutMs / 1000), limit: recall.limit, pauseSeconds: recall.pauseSeconds };
}

/** The config.recall keys a change on the screen sets (isReset: the defaults). */
export function recallConfigPatch(patch: RecallPatch): Record<string, unknown> {
  if (patch.isReset) {
    const { enabled, mode, timeoutMs, pauseSeconds, limit } = DEFAULT_CONFIG.recall;
    return { enabled, mode, timeoutMs, pauseSeconds, limit };
  }
  const next: Record<string, unknown> = {};
  if (patch.mode === "off") next.enabled = false;
  else if (patch.mode) Object.assign(next, { enabled: true, mode: patch.mode });
  if (typeof patch.timeoutSeconds === "number") next.timeoutMs = Math.round(patch.timeoutSeconds * 1000);
  if (typeof patch.limit === "number") next.limit = patch.limit;
  if (typeof patch.pauseSeconds === "number") next.pauseSeconds = patch.pauseSeconds;
  return next;
}

export function captureMethods(calls: EngineCalls): Pick<EngineAdapter, "getCapture" | "getWorklogs" | "updateCapture" | "runSummarize" | "getWorklog"> {
  async function worklogs(): Promise<WorklogEntry[]> {
    try {
      return mapWorklogs(await calls.call<EngineWorklogEntry[]>("GET", "/worklogs"));
    } catch (error) {
      // An engine without worklogs, or a brain with no content folder yet, still shows the capture settings.
      if (error instanceof UiUnavailableError || (error instanceof EngineCallError && error.code === "worklog_no_content")) return [];
      throw error;
    }
  }

  async function autoSave(config: AppConfig): Promise<AutoSaveStatus> {
    try {
      return await calls.call<AutoSaveStatus>("GET", "/captures/auto-save");
    } catch (error) {
      // An engine without the route (an older serve): the screens say it is off and claim no save
      if (error instanceof UiUnavailableError || error instanceof EngineCallError) return { isOn: config.capture.sessions && config.capture.autoSave, lastSavedAt: null, failure: null, hasConnectedTool: true, tools: [], toolsWithOwnHooks: [] };
      throw error;
    }
  }

  async function capture(config: AppConfig, withWorklogs = true): Promise<CaptureState> {
    const maintenance = await calls.getMaintenance();
    const schedule = maintenance ? { enabled: maintenance.schedule.enabled, days: maintenance.schedule.days, times: maintenance.schedule.times } : config.schedule;
    const summarizeRunning = !!maintenance?.running?.steps.some((s) => s.name === "summarize") || (!!maintenance?.running && !maintenance.running.finishedAt);
    const lastSummarize = mapLastSummarize(maintenance?.last ?? null);
    return {
      sessions: config.capture.sessions,
      maskSecrets: config.capture.maskSecrets,
      shouldSkipNonConversations: config.capture.shouldSkipNonConversations,
      autoSave: await autoSave(config),
      recall: mapRecall(config.recall),
      ...mapSchedule(schedule, maintenance ? maintenance.summarize.enabled : config.summarize.enabled),
      scheduleDays: [...schedule.days],
      scheduleTimes: [...schedule.times],
      summarizeEveryMinutes: config.summarize.enabled ? config.summarize.everyMinutes : 0,
      nextRunAt: maintenance?.schedule.nextRunAt ?? null,
      summarizeRunning,
      lastSummarize,
      worklogs: withWorklogs ? await worklogs() : [],
    };
  }

  return {
    async getCapture(opts) {
      return capture(await calls.getConfig(), opts?.worklogs !== false);
    },

    async getWorklogs(opts) {
      const all = await worklogs();
      const offset = Math.max(0, Math.floor(opts?.offset ?? 0));
      const limit = opts?.limit === undefined ? all.length : Math.max(1, Math.floor(opts.limit));
      return { items: all.slice(offset, offset + limit), total: all.length };
    },

    async updateCapture(patch) {
      const config = await calls.getConfig();
      const next: Record<string, unknown> = schedulePatch(config, patch) ?? {};
      const captureNext: Record<string, boolean> = {};
      if (typeof patch.sessions === "boolean") captureNext.sessions = patch.sessions;
      if (typeof patch.autoSave === "boolean") captureNext.autoSave = patch.autoSave;
      if (typeof patch.maskSecrets === "boolean") captureNext.maskSecrets = patch.maskSecrets;
      if (typeof patch.shouldSkipNonConversations === "boolean") captureNext.shouldSkipNonConversations = patch.shouldSkipNonConversations;
      if (Object.keys(captureNext).length) next.capture = captureNext;
      const recallNext = patch.recall ? recallConfigPatch(patch.recall) : {};
      if (Object.keys(recallNext).length) next.recall = recallNext;
      return capture(Object.keys(next).length ? await calls.putConfig(next) : config);
    },

    async runSummarize() {
      await calls.call<MaintenanceRun>("POST", "/summarize", {});
      return capture(await calls.getConfig());
    },

    async getWorklog(date, id) {
      const query = `date=${encodeURIComponent(String(date ?? ""))}&id=${encodeURIComponent(String(id ?? ""))}`;
      return calls.call<WorklogPage>("GET", `/worklogs/page?${query}`);
    },
  };
}
