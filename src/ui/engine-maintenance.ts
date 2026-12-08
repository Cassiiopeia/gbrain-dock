// Docs folders, the summary schedule and worklogs: config.json plus the engine's maintenance runner and docs state.

import type { AppConfig, DocsFolder } from "../core/config.ts";
import type { DocsFolderStatus, MaintenanceRun, WorklogEntry as EngineWorklogEntry } from "../core/contract.ts";
import { DEFAULT_DOC_EXTENSIONS, docsPathProblem, pathKey } from "../core/docs-folders.ts";
import { redactText } from "../core/redact.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import { UiUnavailableError, type CaptureState, type DocsFolderEntry, type DocsSubfolder, type EngineAdapter, type SummarySchedule, type WorklogEntry, type WorklogPage } from "./types.ts";
import { m } from "../core/i18n.ts";

/** UI rows from the engine's per-folder state: a "*" entry sums the folders it expands to. */
export function mapFolderEntries(statuses: DocsFolderStatus[]): DocsFolderEntry[] {
  return statuses.map((entry) => {
    const folders: DocsSubfolder[] = entry.targets.map((target) => ({
      path: target.folder,
      docCount: target.docCount,
      lastIndexedAt: target.lastIndexedAt,
      status: target.status,
      ...(target.error ? { error: redactText(target.error) } : {}),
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
      status: folders.some((folder) => folder.status === "indexing") ? "indexing" : failed ? "error" : "idle",
      folders,
    };
    if (failed?.error) row.error = folders.length > 1 ? `${failed.path}: ${failed.error}` : failed.error;
    if (entry.wildcard && !folders.length) {
      row.status = "error";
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

    async addFolder(path) {
      const clean = typeof path === "string" ? path.trim() : "";
      const problem = docsPathProblem(clean);
      if (problem) throw new EngineCallError("bad_request", problem);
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
    async ingestFolder(path) {
      const target = typeof path === "string" ? path.trim() : "";
      const folder = target ? await known(target) : null;
      if (target && !folder) throw new EngineCallError("bad_request", m("engine-maintenance.06"));
      await calls.call<MaintenanceRun>("POST", "/ingest", folder ? { folder } : {});
      return folders();
    },

    async openFolder(path) {
      const target = typeof path === "string" ? path.trim() : "";
      if (!target) throw new EngineCallError("bad_request", m("engine-maintenance.07"));
      return calls.call<{ opened: string }>("POST", "/docs/open", { path: target });
    },
  };
}

export function captureMethods(calls: EngineCalls): Pick<EngineAdapter, "getCapture" | "updateCapture" | "getWorklog"> {
  async function worklogs(): Promise<WorklogEntry[]> {
    try {
      return mapWorklogs(await calls.call<EngineWorklogEntry[]>("GET", "/worklogs"));
    } catch (error) {
      // An engine without worklogs, or a brain with no content folder yet, still shows the capture settings.
      if (error instanceof UiUnavailableError || (error instanceof EngineCallError && error.code === "worklog_no_content")) return [];
      throw error;
    }
  }

  async function capture(config: AppConfig): Promise<CaptureState> {
    const maintenance = await calls.getMaintenance();
    const schedule = maintenance ? { enabled: maintenance.schedule.enabled, days: maintenance.schedule.days, times: maintenance.schedule.times } : config.schedule;
    return {
      sessions: config.capture.sessions,
      maskSecrets: config.capture.maskSecrets,
      ...mapSchedule(schedule, maintenance ? maintenance.summarize.enabled : config.summarize.enabled),
      worklogs: await worklogs(),
    };
  }

  return {
    async getCapture() {
      return capture(await calls.getConfig());
    },

    async updateCapture(patch) {
      const config = await calls.getConfig();
      const next: Record<string, unknown> = schedulePatch(config, patch) ?? {};
      const captureNext: Record<string, boolean> = {};
      if (typeof patch.sessions === "boolean") captureNext.sessions = patch.sessions;
      if (typeof patch.maskSecrets === "boolean") captureNext.maskSecrets = patch.maskSecrets;
      if (Object.keys(captureNext).length) next.capture = captureNext;
      return capture(Object.keys(next).length ? await calls.putConfig(next) : config);
    },

    async getWorklog(date, id) {
      const query = `date=${encodeURIComponent(String(date ?? ""))}&id=${encodeURIComponent(String(id ?? ""))}`;
      return calls.call<WorklogPage>("GET", `/worklogs/page?${query}`);
    },
  };
}
