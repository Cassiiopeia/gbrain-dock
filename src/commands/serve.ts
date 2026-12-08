// gbrain-dock serve [--tray]: run the supervisor (plus a tray icon) until a signal or `gbrain-dock serve --stop`.
// --status prints the running supervisor's snapshot, --stop shuts it down (or an orphaned server), --once is a health smoke test.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isAutostartEnabled, readAutostartChoice, setAutostart, type RegRunner } from "../core/autostart.ts";
import { ok, DockError, type CommandResult } from "../core/contract.ts";
import type { Ctx } from "../core/context.ts";
import { moveLegacyDefaultDocsFolder } from "../core/docs-default.ts";
import { uiUrl } from "../core/endpoints.ts";
import { isTrayOff } from "../core/headless.ts";
import type { ParsedArgs } from "../cli.ts";
import { connectEngine } from "../serve/client.ts";
import type { FetchLike } from "../serve/probes.ts";
import { realProcessOps } from "../serve/proc.ts";
import { readPortChange, type PortChangeNotice } from "../serve/port-assign.ts";
import { readSupervisor, stopRequestPath } from "../serve/runtime.ts";
import { GbrainServer } from "../serve/server.ts";
import { startSupervisor, type Supervisor, type SupervisorDeps } from "../serve/supervisor.ts";
import { trayHints } from "../ui/tray-hints.ts";
import { openUiWindow } from "../ui/window/open.ts";
import { startTray, type TrayAction, type TrayFactory, type TrayState } from "../ui/tray.ts";
import { portChangeTooltip } from "../ui/port-change-alert.ts";
import type { ServiceHealth } from "../ui/types.ts";
import { computeStatus } from "./status.ts";
import { errorMessage } from "../core/errors.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { labels, m } from "../core/i18n.ts";

export interface ServeDeps extends SupervisorDeps {
  fetch?: FetchLike;
  onceTimeoutMs?: number;
  stopTimeoutMs?: number;
  /** Tray icon factory for --tray (tests pass a fake). */
  tray?: TrayFactory;
  /** Opens the management window for the tray's "open" item and click (default: openUiWindow with its fallbacks). */
  openUrl?: (url: string) => unknown;
  /** How often the tray icon is refreshed from the server state. */
  trayRefreshMs?: number;
  /** reg.exe runner for the tray's sign-in item (tests pass a stub). */
  reg?: RegRunner;
}

const HEALTH: Record<Supervisor["server"]["state"], ServiceHealth> = { running: "running", starting: "degraded", maintenance: "degraded", stopped: "stopped", failed: "error" };
const STATE_LABEL: Record<Supervisor["server"]["state"], string> = labels({ running: "serve.01", starting: "serve.02", maintenance: "serve.03", stopped: "serve.04", failed: "serve.05" });

/** Tray icon state for the current server state; a pending automatic port move is named in the tooltip. */
export function trayState(supervisor: Pick<Supervisor, "server">, portChange: PortChangeNotice | null = null): TrayState {
  const { state, conflict } = supervisor.server.snapshot();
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
  const openWindow = () => (opening = opening.then(() => open(url)).catch((error) => log(`management window not opened: ${errorMessage(error)}`)));
  const onAction = async (action: TrayAction) => {
    log(`menu: ${action}`);
    if (action === "open_ui") void openWindow();
    else if (action === "restart") sup.queue.restart("restart gbrain server (tray)");
    else if (action === "toggle_autostart") await toggleAutostart();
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
        autostartMark = enable;
        tray.update({ ...current(), autostart: enable });
        log(`sign-in start ${enable ? "on" : "off"} (tray)`);
      } catch (error) {
        // An isolated run or a reg.exe failure leaves the setting as it was; the log says why.
        log(`sign-in start not changed: ${errorMessage(error)}`);
      }
    }));
  let last = current();
  let autostartMark = await isAutostartEnabled(ctx, deps.reg);
  const tray = (deps.tray ?? startTray)({ initialHealth: last.health, initialTooltip: last.tooltip, initialAutostart: autostartMark, onAction });
  const hints = trayHints(ctx, tray, log);
  hints.firstRun();
  const refresh = setInterval(() => {
    const next = current();
    // The web UI and `gbrain-dock autostart` record every change in autostart.json; reading it is cheaper than reg.exe.
    const recorded = readAutostartChoice(ctx)?.enabled;
    const markChanged = recorded !== undefined && recorded !== autostartMark;
    if (markChanged) autostartMark = recorded;
    if (markChanged || next.health !== last.health || next.tooltip !== last.tooltip) tray.update(markChanged ? { ...next, autostart: autostartMark } : next);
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
  if (args.flags.status === true) return serveStatus(ctx, deps);
  if (args.flags.stop === true) return serveStop(ctx, deps);

  // An update from a release that used <home>\Documents\gbrain as the default docs folder settles on <home>\gbrain here.
  moveLegacyDefaultDocsFolder(ctx);
  const sup = await startSupervisor(ctx, deps);
  if (args.flags.once === true) {
    let isHealthy = true;
    let error: string | null = null;
    try {
      await sup.server.waitHealthy(deps.onceTimeoutMs ?? 120_000);
    } catch (e) {
      // waitHealthy rejects only on its timeout: the smoke test reports "unhealthy" with that reason.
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
