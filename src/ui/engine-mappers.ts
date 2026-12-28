// Engine API results mapped to the web UI's view types (doctor, setup steps, status, logs, update).

import type { AppConfig } from "../core/config.ts";
import type { EngineStatus, ExternalServer, PortConflict } from "../core/contract.ts";
import type { UpdatePlan } from "../core/update.ts";
import type { SelfUpdateView } from "../serve/self-update.ts";
import { redactText } from "../core/redact.ts";
import type { DoctorReport } from "../commands/doctor.ts";
import type { SetupStep } from "../commands/setup.ts";
import type { PortChangeNotice } from "../serve/port-assign.ts";
import { portChangeAlert } from "./port-change-alert.ts";
import { databaseAddressAlert, needsDashboard } from "./database-address-alert.ts";
import { windowNotice } from "./window-notice.ts";
import type { ComponentStatus, DoctorCheck, LogEntry, OnboardingState, ServiceHealth, StatusAlert, SystemStatus, UpdateState } from "./types.ts";
import { m } from "../core/i18n.ts";

export function mapDoctorChecks(report: DoctorReport): DoctorCheck[] {
  return report.checks.map((check) => ({
    id: check.id,
    label: check.label,
    ok: check.ok,
    detail: redactText(check.detail),
    ...(check.fix ? { fixHint: check.fix } : {}),
  }));
}

export function mapSetupSteps(steps: SetupStep[], applied: boolean): OnboardingState["installSteps"] {
  return steps.map((step) => {
    let status: "pending" | "running" | "done" | "error";
    if (!applied) status = step.kind === "none" ? "done" : "pending";
    else if (step.outcome === "failed") status = "error";
    else if (step.outcome === "done" || (step.outcome === "skipped" && step.kind === "none")) status = "done";
    else status = "pending";
    const detail = status === "error" ? step.error ?? step.detail : status === "pending" && step.kind === "manual" && step.command ? step.command : step.detail;
    return { id: step.id, label: step.label, status, detail: redactText(detail ?? "") };
  });
}

const SERVER_HEALTH: Record<EngineStatus["server"]["state"], ServiceHealth> = {
  running: "running",
  starting: "degraded",
  maintenance: "degraded",
  stopped: "stopped",
  failed: "error",
};

export function parseLogLine(line: string): LogEntry {
  const parts = line.match(/^(\S+) (?:(ERROR) )?\[([^\]]+)\] (.*)$/);
  const message = redactText(parts ? parts[4] : line);
  const level: LogEntry["level"] = parts?.[2] ? "error" : /\b(error|failed|fatal|exception)\b/i.test(message) ? "error" : /\bwarn(ing)?\b/i.test(message) ? "warn" : "info";
  return { ts: parts ? parts[1] : "", level, source: parts ? parts[3] : "gbrain-dock", message };
}

/** Dashboard alert shown only when the app could not move itself to the installed location (it retries at the next start). */
export function notInstalledAlert(auto: { notInstalled: string | null; notInstalledError?: string | null; availableVersion: string | null } | null | undefined): StatusAlert | null {
  if (!auto?.notInstalled || !auto.notInstalledError) return null;
  return {
    title: m("engine-mappers.not-installed-title", { version: auto.availableVersion ? ` (${auto.availableVersion})` : "" }),
    detail: m("engine-mappers.not-installed-detail", { folder: auto.notInstalled, error: auto.notInstalledError }),
  };
}

/** Dashboard alert for a gbrain port held by a program gbrain-dock did not start. */
export function portConflictAlert(conflict: PortConflict | null | undefined): StatusAlert | null {
  if (!conflict) return null;
  const holder = conflict.holder === "gbrain" ? `${m("engine-mappers.01")}${conflict.holderVersion ? ` (${conflict.holderVersion})` : ""}` : m("engine-mappers.02");
  const free = conflict.suggestedPort ? `${m("engine-mappers.03")}${conflict.suggestedPort}` : m("engine-mappers.04");
  return {
    title: `${m("engine-mappers.05", { port: conflict.port })}`,
    detail: `${m("engine-mappers.06", { port: conflict.port, holder, free })}`,
    command: conflict.fix,
    view: "settings",
  };
}

/** Dashboard alert for a gbrain server the user started that holds this brain (used as is, or the reason none was started). */
export function externalServerAlert(external: ExternalServer | null | undefined): StatusAlert | null {
  if (!external) return null;
  const where = external.port ? m("engine-mappers.external-port", { port: external.port }) : m("engine-mappers.external-port-unknown");
  const kind = external.mode === "adopted" ? "adopted" : "blocked";
  return {
    title: m(`engine-mappers.external-${kind}-title`),
    detail: m(`engine-mappers.external-${kind}-detail`, { pid: external.pid, where }),
    ...(external.fix ? { command: external.fix } : {}),
    view: "settings",
  };
}

/** Notice for a gbrain server that answers on the port although gbrain-dock runs none. */
function reachedServerNotice(server: EngineStatus["server"]): StatusAlert | null {
  if (!server.isReachedOnly) return null;
  return { title: m("engine-mappers.reached-title", { port: server.port }), detail: m("engine-mappers.reached-detail", { port: server.port }), isNotice: true };
}

const OLLAMA_STATE: Record<NonNullable<EngineStatus["ollama"]["state"]>, { health: ServiceHealth; detailKey: string }> = {
  running: { health: "running", detailKey: "engine-mappers.07" },
  external: { health: "running", detailKey: "engine-mappers.08" },
  starting: { health: "degraded", detailKey: "engine-mappers.09" },
  stopped: { health: "stopped", detailKey: "engine-mappers.10" },
  failed: { health: "error", detailKey: "engine-mappers.11" },
};

/** Start/stop buttons only while the app manages Ollama (ollama.manage); one it did not start cannot be stopped from here. */
function ollamaActions(ollama: EngineStatus["ollama"]): ComponentStatus["actions"] {
  if (!ollama.state || !ollama.managed) return undefined;
  return { start: ollama.state === "stopped" || ollama.state === "failed", stop: ollama.state === "running" || ollama.state === "starting" };
}

/** Ollama health; the managed state (ollama.manage) is finer than reachability when the engine reports it. */
export function ollamaComponent(ollama: EngineStatus["ollama"]): Pick<ComponentStatus, "health" | "detail" | "note"> {
  const managed = ollama.managed && ollama.state ? OLLAMA_STATE[ollama.state] : undefined;
  if (managed) return { health: managed.health, detail: m(managed.detailKey) };
  return ollama.reachable ? { health: "running", detail: m("engine-mappers.12") } : { health: "stopped", detail: m("engine-mappers.13") };
}

function llmDetail({ llm, apiKey }: EngineStatus): string {
  if (llm.ready) return llm.needsKey ? m("engine-mappers.19") : m("engine-mappers.noKeyNeeded");
  return llm.needsKey && !apiKey.stored ? m("engine-mappers.20") : m("engine-mappers.notChosen");
}

export function mapEngineStatus(status: EngineStatus, config: AppConfig, logs: string[], serverStartedAt: string | null, now: Date, portChange: PortChangeNotice | null = null): SystemStatus {
  const server = status.server;
  const health = server.isReachedOnly ? "running" : (SERVER_HEALTH[server.state] ?? "error");
  const gbrainDetail = server.isReachedOnly ? m("engine-mappers.reached") : server.state === "running" ? m("engine-mappers.running") : server.state === "stopped" ? m("engine-mappers.stopped") : server.state === "starting" || server.state === "maintenance" ? m("engine-mappers.preparing") : m("engine-mappers.offline");
  const lastError = server.lastErrorSaid ?? server.lastError;
  const gbrainNote = lastError ? redactText(lastError) : server.version ? `gbrain ${server.version}` : undefined;
  const allComponents: ComponentStatus[] = [
    {
      id: "gbrain",
      name: m("engine-mappers.14"),
      health,
      detail: gbrainDetail,
      ...(gbrainNote ? { note: gbrainNote } : {}),
      endpoint: `http://${config.bind}:${server.port}/mcp`,
    },
    {
      id: "ollama",
      name: "Ollama",
      ...ollamaComponent(status.ollama),
      endpoint: config.ollama.url,
      actions: ollamaActions(status.ollama),
    },
    {
      id: "embedding",
      name: `${m("engine-mappers.15", { embeddingModel: config.ollama.embeddingModel })}`,
      health: status.ollama.model ? "running" : status.ollama.reachable ? "degraded" : "stopped",
      detail: status.ollama.model ? m("engine-mappers.16") : status.ollama.reachable ? `${m("engine-mappers.17")}${config.ollama.embeddingModel}` : m("engine-mappers.18"),
    },
    {
      id: "llm",
      name: m("engine-mappers.llm"),
      // No provider is a choice, not a fault
      health: status.llm.ready || config.ai.provider === null ? "running" : "degraded",
      detail: config.ai.provider === null ? m("engine-mappers.noAi") : llmDetail(status),
      endpoint: config.ai.baseUrl,
    },
  ];
  const components = config.ai.isEmbeddingEnabled ? allComponents : allComponents.filter((component) => component.id !== "ollama" && component.id !== "embedding");
  const started = server.state === "running" && serverStartedAt ? Date.parse(serverStartedAt) : NaN;
  return {
    dockVersion: status.version,
    gbrainRef: server.version ?? config.gbrain.pinnedRef,
    uptimeSec: Number.isFinite(started) ? Math.max(0, Math.floor((now.getTime() - started) / 1000)) : 0,
    pid: server.pid,
    serverState: health,
    ...(server.state === "starting" ? { serverStarting: true } : {}),
    ...(server.isReachedOnly ? { isServerReachedOnly: true } : {}),
    onboardingCompleted: status.isBrainReady || status.isBrainConfigDamaged === true || needsDashboard(server.addressNotice),
    ...(status.isBrainConfigDamaged ? { isBrainConfigDamaged: true } : {}),
    ...(needsDashboard(server.addressNotice) ? { needsDashboard: true } : {}),
    ...(status.isRestoreNeeded ? { isRestoreNeeded: true } : {}),
    components,
    logs: logs.map(parseLogLine),
    alert: portConflictAlert((server as { conflict?: PortConflict | null }).conflict) ?? externalServerAlert(server.external) ?? databaseAddressAlert(server.addressNotice) ?? reachedServerNotice(server) ?? portChangeAlert(portChange),
    windowNotice: windowNotice(status.windowFallback),
  };
}

export function mapUpdatePlan(plan: UpdatePlan, auto: boolean, checkedAt: string): UpdateState {
  return {
    currentVersion: plan.current,
    latestVersion: plan.latest?.version ?? "-",
    hasUpdate: plan.action === "update",
    manualUrl: plan.action === "update" ? (plan.selfUpdate?.manualUrl ?? null) : null,
    auto,
    channel: "stable",
    source: plan.feedUrl,
    lastCheckedAt: checkedAt,
    status: plan.action === "update" ? "idle" : "up_to_date",
    progressPct: 0,
    releaseNotes: plan.latest ? `channel ${plan.latest.channel}, published ${plan.latest.publishedAt}` : "",
  };
}

const UPDATE_PROGRESS_PCT: Record<string, number> = { downloading: 20, waiting_queue: 40, swapping: 60, stopping: 80, restarting: 90 };

/** The update state with the engine's self update progress (GET /update/progress) merged in. */
export function withUpdateProgress(state: UpdateState, view: SelfUpdateView | null): UpdateState {
  if (!view) return state;
  return withProgressPhase(withAutoCheck(state, view.auto), view);
}

/** The automatic check's schedule and held-back release; a version it saw fills in a page that never checked itself. */
function withAutoCheck(state: UpdateState, auto: SelfUpdateView["auto"]): UpdateState {
  if (!auto) return state;
  const isUnchecked = state.latestVersion === "-";
  const sawNewer = isUnchecked && auto.availableVersion;
  // A check that found nothing newer means the running version is the latest one.
  const sawCurrent = isUnchecked && !auto.availableVersion && auto.lastCheckAt && !auto.lastError;
  return {
    ...state,
    auto: auto.auto,
    ...(sawNewer ? { latestVersion: auto.availableVersion!, hasUpdate: true, lastCheckedAt: state.lastCheckedAt ?? auto.lastCheckAt } : {}),
    ...(sawCurrent ? { latestVersion: state.currentVersion, lastCheckedAt: state.lastCheckedAt ?? auto.lastCheckAt } : {}),
    autoCheck: {
      intervalHours: auto.intervalHours,
      nextCheckAt: auto.nextCheckAt,
      lastCheckAt: auto.lastCheckAt,
      explicit: auto.autoExplicit,
      error: auto.lastError ? redactText(auto.lastError) : null,
      hold: auto.hold ? { ...auto.hold, reason: redactText(auto.hold.reason) } : null,
    },
  };
}

function withProgressPhase(state: UpdateState, view: SelfUpdateView): UpdateState {
  const last = view.last ? { outcome: view.last.outcome, fromVersion: view.last.fromVersion, targetVersion: view.last.targetVersion, finishedAt: view.last.finishedAt, error: view.last.error ? redactText(view.last.error) : null, errorWhy: view.last.errorWhy } : null;
  if (view.phase === "idle") return { ...state, updating: null, lastUpdate: last };
  if (view.phase === "failed") return { ...state, updating: null, lastUpdate: last, status: "error", error: redactText(view.error ?? m("engine-mappers.update-failed")) };
  return { ...state, updating: { phase: view.phase, message: view.message ?? "", target: view.target }, lastUpdate: last, status: "updating", progressPct: UPDATE_PROGRESS_PCT[view.phase] ?? 10 };
}
