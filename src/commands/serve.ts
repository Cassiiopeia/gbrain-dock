// gbrain-dock serve [--tray]: run the supervisor (plus a tray icon) until a signal or `gbrain-dock serve --stop`.
// --status prints the running supervisor's snapshot, --stop shuts it down (or an orphaned server), --once is a health smoke test.

import { hasCutSwap } from "../database/private-server-swap.ts";
import { narrowMcpFiles, scrubReceipts } from "../harness/receipts.ts";
import { pruneOldLogs } from "../logs/retention.ts";
import { rememberRecommendations } from "../core/recommended-baseline.ts";
import { pruneSessionCopies } from "../maintenance/session-copies.ts";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isAutostartEnabled, readAutostartChoice, setAutostart, type RegRunner } from "../core/autostart.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import { withSavedConfig, type Ctx } from "../core/context.ts";
import { moveLegacyDefaultDocsFolder } from "../core/docs-default.ts";
import { uiUrl } from "../core/endpoints.ts";
import { isTrayOff } from "../core/headless.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine } from "../serve/client.ts";
import type { FetchLike } from "../serve/probes.ts";
import { realProcessOps } from "../serve/proc.ts";
import { spawnDetached } from "../serve/detached.ts";
import { readPortChange, type PortChangeNotice } from "../serve/port-assign.ts";
import { readSupervisor, stopRequestPath } from "../serve/runtime.ts";
import { GbrainServer } from "../serve/server.ts";
import { startSupervisor, type Supervisor, type SupervisorDeps } from "../serve/supervisor.ts";
import { supervisorCommand } from "./launch.ts";
import { forgetUserStop } from "../database/private-server.ts";
import { startWithDock, stopWithDock } from "../database/private-server-with-dock.ts";
import { makeAppLog } from "../core/app-log.ts";
import { registerUninstallEntry } from "../core/uninstall-entry.ts";
import { registerStartMenuShortcut } from "../core/start-menu-shortcut.ts";
import { isCompiledDock } from "../core/runtime-install.ts";
import { isSameFile } from "../core/same-file.ts";
import { ensureInstalled } from "../core/self-install.ts";
import { installLayout } from "../core/update.ts";
import { requestUiView } from "../ui/view-request.ts";
import { VERSION } from "../version.ts";
import { trayHints } from "../ui/tray-hints.ts";
import { openUiWindow } from "../ui/window/open.ts";
import { startTray, type TrayAction, type TrayFactory, type TrayState } from "../ui/tray.ts";
import { portChangeTooltip } from "../ui/port-change-alert.ts";
import type { ServiceHealth } from "../ui/types.ts";
import { computeStatus } from "./status.ts";
import { errorMessage } from "../core/errors.ts";
import { DISPLAY_NAME, PRODUCT_NAME } from "../core/product.ts";
import { labels, language, m } from "../core/i18n.ts";
import { finishInterruptedMoveBack, queueOwedRestore } from "./move-back-startup.ts";
import { hasUnfinishedMoveBack } from "../database/move-back-journal.ts";

const SESSION_COPY_PRUNE_MILLISECONDS = 86_400_000;

export interface ServeDeps extends SupervisorDeps {
  /** Record uncaught errors in the log before the process ends (set by the CLI, not by tests). */
  shouldRecordCrashes?: boolean;
  /** Starts the installed copy when this exe runs from elsewhere (default: detached process). */
  spawnDetached?: (cmd: string[]) => unknown;
  fetch?: FetchLike;
  onceTimeoutMs?: number;
  stopTimeoutMs?: number;
  /** Tray icon factory for --tray (tests pass a fake). */
  tray?: TrayFactory;
  /** Opens the management window for the tray's "open" item and click (default: openUiWindow with its fallbacks). */
  openUrl?: (url: string) => unknown;
  /** How often the tray icon is refreshed from the server state. */
  trayRefreshMs?: number;
}

const HEALTH: Record<Supervisor["server"]["state"], ServiceHealth> = { running: "running", starting: "degraded", maintenance: "degraded", stopped: "stopped", failed: "error" };
const STATE_LABEL: Record<Supervisor["server"]["state"], string> = labels({ running: "serve.01", starting: "serve.02", maintenance: "serve.03", stopped: "serve.04", failed: "serve.05" });

/** Tray icon state for the current server state; a pending automatic port move is named in the tooltip. */
export function trayState(supervisor: Pick<Supervisor, "server"> & Partial<Pick<Supervisor, "selfUpdate">>, portChange: PortChangeNotice | null = null): TrayState {
  const { state, conflict } = supervisor.server.snapshot();
  // A running self update outranks the server state: the server is about to be stopped on purpose.
  const update = supervisor.selfUpdate?.snapshot();
  if (update && update.phase !== "idle" && update.phase !== "failed") return { health: "degraded", tooltip: m("serve.updating", { product: DISPLAY_NAME }) };
  if (conflict) {
    const free = conflict.suggestedPort ? `${m("serve.06")}${conflict.suggestedPort}` : "";
    return { health: "error", tooltip: m("serve.07", { product: DISPLAY_NAME, port: conflict.port, free }) };
  }
  return { health: HEALTH[state], tooltip: portChangeTooltip(`${DISPLAY_NAME}: ${STATE_LABEL[state]}`, portChange) };
}

/** Shows the tray for a running supervisor until it stops; "quit" stops the supervisor. */
async function attachTray(ctx: Ctx, sup: Supervisor, deps: ServeDeps): Promise<void> {
  const log = (message: string) => sup.server.log.write("tray", message);
  const url = uiUrl(sup.uiPort);
  const current = () => trayState(sup, readPortChange(ctx));
  const open = deps.openUrl ?? ((target: string) => openUiWindow(ctx, target, { log }));
  // Clicks open one window at a time: a second click waits and then only brings the open window to the front.
  let opening: Promise<unknown> = Promise.resolve();
  const openWindow = (hash = "") => (opening = opening.then(() => open(hash ? uiUrl(sup.uiPort, hash) : url)).catch((error) => log(`management window not opened: ${errorMessage(error)}`)));
  const onAction = async (action: TrayAction) => {
    log(`menu: ${action}`);
    if (action === "open_ui") void openWindow();
    else if (action === "feedback") {
      // A window that is already open cannot be pointed at another address: the page picks the request up and navigates itself.
      requestUiView("feedback");
      void openWindow("feedback");
    } else if (action === "restart") sup.queue.restart("restart gbrain server (tray)");
    else if (action === "toggle_autostart") await toggleAutostart();
    else if (action === "menu_opening") await refreshAutostartMark();
    else if (action === "quit") await sup.stop("quit from the tray");
  };
  // The tray item reads and writes the same registry value and choice file as the command and the web UI.
  // Clicks run one after another so two quick toggles never read the same state.
  let toggling: Promise<void> = Promise.resolve();
  const toggleAutostart = () =>
    (toggling = toggling.then(async () => {
      try {
        const enable = !(await isAutostartEnabled(ctx, deps.reg));
        await setAutostart(ctx, enable, deps.reg);
        autostartMark = recordedSeen = enable;
        tray.update({ ...current(), autostart: enable });
        log(`sign-in start ${enable ? "on" : "off"} (tray)`);
      } catch (error) {
        // An isolated run or a reg.exe failure leaves the setting as it was; the log says why.
        log(`sign-in start not changed: ${errorMessage(error)}`);
      }
    }));
  // Opening the menu re-reads the registry, so a Run value changed outside the app shows up at once.
  const refreshAutostartMark = () =>
    (toggling = toggling.then(async () => {
      try {
        autostartMark = await isAutostartEnabled(ctx, deps.reg);
        tray.update({ ...current(), autostart: autostartMark });
      } catch (error) {
        // A registry read failure keeps the previous mark; the log says why.
        log(`sign-in start state not read: ${errorMessage(error)}`);
      }
    }));
  let last = current();
  let menuLanguage = language();
  let autostartMark = await isAutostartEnabled(ctx, deps.reg);
  // The registry decides the first check mark; later the recorded choice only counts when it changes. A Run value that
  // disagrees with an old record (installer, manual edit) would otherwise be flipped to "off" on the first refresh.
  let recordedSeen = readAutostartChoice(ctx)?.enabled;
  const tray = (deps.tray ?? startTray)({ initialHealth: last.health, initialTooltip: last.tooltip, initialAutostart: autostartMark, onAction });
  const hints = trayHints(ctx, tray, log);
  hints.firstRun();
  const refresh = setInterval(() => {
    // Reads the saved language: with no window open nothing else notices a change made on the command line
    withSavedConfig(ctx);
    const next = current();
    // The web UI and `gbrain-dock autostart` record every change in autostart.json; reading it is cheaper than reg.exe.
    const recorded = readAutostartChoice(ctx)?.enabled;
    const markChanged = recorded !== undefined && recorded !== recordedSeen;
    if (markChanged) autostartMark = recordedSeen = recorded;
    const languageChanged = language() !== menuLanguage;
    menuLanguage = language();
    if (markChanged || languageChanged || next.health !== last.health || next.tooltip !== last.tooltip) tray.update(markChanged ? { ...next, autostart: autostartMark } : next);
    hints.windowClosed();
    last = next;
  }, deps.trayRefreshMs ?? 2000);
  let isStopped = false;
  void tray.exited.then(() => {
    if (!isStopped) log("tray icon process exited; gbrain-dock serve keeps running (gbrain-dock serve --stop to end it)");
  });
  void sup.stopped.then(() => {
    isStopped = true;
    clearInterval(refresh);
    tray.stop();
  });
}

async function serveStatus(ctx: Ctx, deps: ServeDeps): Promise<CommandResult> {
  const engine = await connectEngine(ctx, { fetch: deps.fetch });
  if (engine) {
    const queue = await engine.call("GET", "/queue");
    return queue.ok ? ok("serve status", "running", queue.data) : queue;
  }
  const status = await computeStatus(ctx, { fetch: deps.fetch });
  return ok("serve status", "not_running", { running: null, queued: [], recent: [], server: status.server }, { next: "gbrain-dock serve" });
}

/** Dock's own database first: repairing an interrupted move reads from it. */
async function startDatabaseThenRepair(ctx: Ctx): Promise<void> {
  // A database the person turned off stays off only while that Dock runs
  forgetUserStop(ctx);
  await startWithDock(ctx);
  try {
    await finishInterruptedMoveBack(ctx);
  } catch (error) {
    // With a journal still there the server stays off and the screen says why: Dock starts so the person can read it
    if (!hasUnfinishedMoveBack(ctx) && !hasCutSwap(ctx)) throw error;
    process.stderr.write(`[restore recovery] failed : ${errorMessage(error)}\n`);
  }
}

async function serveStop(ctx: Ctx, deps: ServeDeps): Promise<CommandResult> {
  const record = readSupervisor(ctx);
  const processOps = deps.server?.proc ?? realProcessOps;
  if (!record || !processOps.isAlive(record.pid)) {
    // A supervisor that died without cleaning up can leave its gbrain server running: stop it the way serve does at start.
    const orphan = await new GbrainServer(ctx, deps.server).cleanupOrphan();
    return ok("serve stop", orphan.killed ? "stopped" : "not_running", { pid: record?.pid ?? null, orphanKilled: orphan.killed }, { apply: orphan.killed !== null });
  }
  const file = stopRequestPath(ctx);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, new Date().toISOString());
  const deadline = Date.now() + (deps.stopTimeoutMs ?? 120_000);
  while (Date.now() < deadline) {
    const current = readSupervisor(ctx);
    if (!current || current.pid !== record.pid || !processOps.isAlive(record.pid)) return ok("serve stop", "stopped", { pid: record.pid }, { apply: true });
    await Bun.sleep(250);
  }
  throw new DockError("stop_timeout", `gbrain-dock serve (pid ${record.pid}) did not stop in time`, "check the log: <stateDir>/logs/gbrain-server.log");
}

export async function serveCommand(ctx: Ctx, args: ParsedArgs, deps: ServeDeps = {}): Promise<CommandResult> {
  if (deps.shouldRecordCrashes) installCrashHooks(ctx);
  if (args.flags.status === true) return serveStatus(ctx, deps);
  if (args.flags.stop === true) return serveStop(ctx, deps);

  // An exe started from outside the install folder hands over to the installed copy (same arguments) and ends.
  if (args.flags.once !== true && process.platform === "win32" && !ctx.isolated && isCompiledDock() && !isSameFile(process.execPath, installLayout(ctx).exe)) {
    const installed = ensureInstalled(ctx);
    if (installed.exe) {
      (deps.spawnDetached ?? spawnDetached)(supervisorCommand(ctx, [installed.exe], args, process.platform, args.flags.tray === true));
      return ok("serve", "handed_off", { exe: installed.exe, install: { action: installed.action, note: installed.note } }, { apply: true });
    }
  }
  // An update from a release that used <home>\Documents\gbrain as the default docs folder settles on <home>\gbrain here.
  moveLegacyDefaultDocsFolder(ctx);
  // Receipts written before 0.7.1 kept access keys.
  scrubReceipts(ctx.stateDir);
  narrowMcpFiles(ctx.stateDir);
  pruneOldLogs(ctx, ctx.now().getTime());
  rememberRecommendations(ctx);
  // Copies of removed conversations end after their days, also on a computer that stays on for weeks
  pruneSessionCopies(ctx);
  setInterval(() => pruneSessionCopies(ctx), SESSION_COPY_PRUNE_MILLISECONDS).unref();
  // A self update starts the new exe the way this one was started (tray or not, same --home and --port).
  const relaunch = deps.relaunch ?? ((c: Ctx, exe: string) => supervisorCommand(c, [exe], args, process.platform, args.flags.tray === true));
  const sup = await startSupervisor(ctx, { ...deps, relaunch, beforeServer: startDatabaseThenRepair, afterServer: stopWithDock }).catch((e) => {
    // launch starts serve without a console, so a refused start is readable only here
    makeAppLog(ctx).error("serve", `not started: ${errorMessage(e)}`);
    throw e;
  });
  queueOwedRestore(ctx, sup.queue);
  // The installed app is listed in Apps & features with its current version (refreshed at every start, so an update
  // shows the new one) and in the Start Menu, so it can be reopened from Windows search.
  if (isSameFile(process.execPath, installLayout(ctx).exe)) {
    const entry = await registerUninstallEntry(ctx, VERSION);
    if (!entry.ok && entry.error !== "skipped") sup.server.log.write(PRODUCT_NAME, `Apps & features entry not written: ${entry.error}`);
    const shortcut = await registerStartMenuShortcut(ctx);
    if (!shortcut.ok && shortcut.error !== "skipped") sup.server.log.write(PRODUCT_NAME, `Start Menu shortcut not written: ${shortcut.error}`);
  }
  if (args.flags.once === true) {
    let isHealthy = true;
    let error: string | null = null;
    try {
      await sup.server.waitHealthy(deps.onceTimeoutMs ?? 120_000);
    } catch (e) {
      // waitHealthy rejects on its timeout or when the start is given up: the smoke test reports "unhealthy" with that reason.
      isHealthy = false;
      error = errorMessage(e);
    }
    const snapshot = sup.server.snapshot();
    await sup.stop("--once");
    return ok("serve", isHealthy ? "healthy" : "unhealthy", { server: { ...snapshot, lastError: snapshot.lastError ?? error }, uiPort: sup.uiPort });
  }

  if (args.flags.tray === true) {
    if (isTrayOff(ctx)) sup.server.log.write("tray", `tray icon off (${ctx.env.GBRAIN_DOCK_HEADLESS ? `GBRAIN_DOCK_HEADLESS=${ctx.env.GBRAIN_DOCK_HEADLESS}` : "isolated --home run; GBRAIN_DOCK_HEADLESS=0 shows it"})`);
    else await attachTray(ctx, sup, deps);
  }

  const onSignal = (signal: string) => void sup.stop(`signal ${signal}`);
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", ...(process.platform === "win32" ? (["SIGBREAK"] as NodeJS.Signals[]) : [])];
  for (const signal of signals) process.on(signal, onSignal);
  await sup.stopped;
  for (const signal of signals) process.off(signal, onSignal);
  return ok("serve", "stopped", { server: sup.server.snapshot(), queue: sup.queue.snapshot(), tray: args.flags.tray === true });
}

/** An error nobody caught ends serve as before, but its stack is first written to the log. */
function installCrashHooks(ctx: Ctx): void {
  const log = makeAppLog(ctx);
  const crash = (kind: string) => (reason: unknown) => {
    log.error("process", `${kind}: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
    process.exit(1);
  };
  process.on("uncaughtException", crash("uncaught exception"));
  process.on("unhandledRejection", crash("unhandled rejection"));
}
