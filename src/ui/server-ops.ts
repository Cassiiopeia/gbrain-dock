// Process-level routes of the UI server: stop serve, Ollama start/stop, the log views, storage, uninstall and the settings reset.
// Returns the data to answer with, or undefined when the request is not one of them.

import { m } from "../core/i18n.ts";
import type { RecommendedKey } from "../core/recommended.ts";
import type { EngineAdapter, LogFile, UninstallChoices } from "./types.ts";

export async function opsRoute(api: EngineAdapter, method: string, pathname: string, query: URLSearchParams, readBody: <T>() => Promise<T>): Promise<{ data: unknown } | undefined> {
  switch (`${method} ${pathname}`) {
    case "GET /api/settings/reset":
      return { data: await api.getSettingsReset() };
    case "POST /api/settings/reset":
      return { data: await api.runSettingsReset((await readBody<{ keys: string[] }>()).keys) };
    case "POST /api/settings/reset/restore":
      await readBody<Record<string, never>>();
      return { data: await api.restoreSettingsReset() };
    case "POST /api/uninstall/sizes/stop":
      await readBody<Record<string, never>>();
      return { data: await api.stopUninstallSizes() };
    case "POST /api/serve/stop":
      await readBody<Record<string, never>>();
      return { data: await api.stopServe() };
    case "POST /api/ollama/control": {
      const body = await readBody<{ action: "start" | "stop" }>();
      if (!["start", "stop"].includes(body.action)) throw new Error(m("server-routes.start-stop"));
      return { data: await api.controlOllama(body.action) };
    }
    case "GET /api/database":
      return { data: await api.getDatabase() };
    case "GET /api/database/left-behind":
      return { data: await api.getDatabaseLeftBehind() };
    case "POST /api/database/check":
      return { data: await api.checkDatabase(await readBody()) };
    case "POST /api/database/new-database":
      return { data: await api.createDatabase(await readBody()) };
    case "GET /api/database/pages-since-move":
      return { data: await api.getPagesSinceMove() };
    case "GET /api/database/writer":
      return { data: await api.getDatabaseWriter() };
    case "GET /api/database/waiting-saves":
      return { data: await api.getWaitingSaves() };
    case "GET /api/database/kept":
      return { data: await api.getDatabaseKept() };
    case "GET /api/database/private":
      return { data: await api.getPrivateServer() };
    case "POST /api/database/private/setup":
      await readBody<Record<string, never>>();
      return { data: await api.setUpPrivateServer() };
    case "POST /api/database/private/start":
      await readBody<Record<string, never>>();
      return { data: await api.startPrivateServer() };
    case "POST /api/database/private/use-builtin":
      await readBody<Record<string, never>>();
      return { data: await api.useBuiltinDatabase() };
    case "POST /api/database/private/cancel":
      await readBody<Record<string, never>>();
      return { data: await api.cancelPrivateServer() };
    case "POST /api/database/new-brain":
      return { data: await api.chooseNewBrainServer(await readBody()) };
    case "POST /api/database/link-pages":
      await readBody<Record<string, never>>();
      return { data: await api.linkDatabasePages() };
    case "POST /api/database/move":
      return { data: await api.moveDatabase((await readBody<{ planHash: string }>()).planHash) };
    case "POST /api/database/inspect":
      await readBody<Record<string, never>>();
      return { data: await api.inspectDatabaseMove() };
    case "POST /api/database/continue":
      await readBody<Record<string, never>>();
      return { data: await api.continueDatabaseMove() };
    case "POST /api/database/go-back":
      return { data: await api.goBackDatabase((await readBody<{ expect?: string }>()).expect) };
    case "POST /api/database/keep":
      await readBody<Record<string, never>>();
      return { data: await api.keepDatabase() };
    case "POST /api/database/move-back":
      return { data: await api.moveDatabaseBack(await readBody<{ confirmation: string | null }>()) };
    case "POST /api/database/connect":
      await readBody<Record<string, never>>();
      return { data: await api.connectMovedDatabase() };
    case "GET /api/recommended":
      return { data: await api.getRecommended() };
    case "POST /api/recommended/apply":
      return { data: await api.applyRecommended((await readBody<{ keys: RecommendedKey[] }>()).keys) };
    case "POST /api/recommended/undo":
      await readBody<Record<string, never>>();
      return { data: await api.undoRecommended() };
    case "POST /api/recommended/dismiss":
      await readBody<Record<string, never>>();
      return { data: await api.dismissRecommended() };
    case "POST /api/recommended/forget":
      await readBody<Record<string, never>>();
      return { data: await api.forgetRecommendedUndo() };
    case "GET /api/brain-repair":
      return { data: await api.getBrainRepair(query.get("asking") === "1") };
    case "POST /api/brain-repair/run":
      await readBody<Record<string, never>>();
      return { data: await api.pressBrainRepair("run") };
    case "POST /api/brain-repair/check":
      await readBody<Record<string, never>>();
      return { data: await api.pressBrainRepair("check") };
    case "POST /api/brain-repair/cancel":
      await readBody<Record<string, never>>();
      return { data: await api.pressBrainRepair("cancel") };
    case "POST /api/brain-repair/put-back":
      await readBody<Record<string, never>>();
      return { data: await api.pressBrainRepair("put-back") };
    case "POST /api/brain-repair/dismiss":
      await readBody<Record<string, never>>();
      return { data: await api.pressBrainRepair("dismiss") };
    case "GET /api/backup":
      return { data: await api.getBackups() };
    case "POST /api/backup/create":
      await readBody<Record<string, never>>();
      return { data: await api.createBackup() };
    case "POST /api/backup/restore":
      return { data: await api.restoreBackup(await readBody()) };
    case "POST /api/backup/attachments":
      await readBody<Record<string, never>>();
      return { data: await api.retryAttachments() };
    case "POST /api/backup/finish":
      await readBody<Record<string, never>>();
      return { data: await api.finishRestore() };
    case "GET /api/shell-path":
      return { data: await api.getShellPath() };
    case "POST /api/shell-path":
      return { data: await api.setShellPath((await readBody<{ isAdded: boolean }>()).isAdded === true) };
    case "GET /api/logs":
      return { data: await api.getLogs((query.get("file") ?? "server") as LogFile, Number(query.get("tail")) || undefined) };
    case "GET /api/logs/merged":
      return { data: await api.getMergedLogs(Object.fromEntries(query)) };
    case "GET /api/logs/files":
      return { data: await api.getLogFiles() };
    case "GET /api/logs/problem":
      return { data: await api.getLogProblem(query.get("since") ?? undefined) };
    case "POST /api/logs/open":
      await readBody<Record<string, never>>();
      return { data: await api.openLogsFolder() };
    case "GET /api/storage":
      return { data: await api.getStorage() };
    case "POST /api/storage/open":
      return { data: await api.openStorage((await readBody<{ id: string }>()).id) };
    case "POST /api/storage/cleanup":
      return { data: await api.cleanupStorage() };
    case "GET /api/uninstall/options":
      return { data: await api.getUninstallOptions() };
    case "POST /api/uninstall/plan":
      return { data: await api.getUninstallPlan((await readBody<{ choices: UninstallChoices }>()).choices) };
    case "POST /api/uninstall/run": {
      const body = await readBody<{ confirm: string; choices: UninstallChoices }>();
      return { data: await api.runUninstall(body.confirm, body.choices) };
    }
    default:
      return undefined;
  }
}
