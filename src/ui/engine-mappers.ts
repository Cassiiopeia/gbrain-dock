// Engine API results mapped to the web UI's view types (doctor, setup steps, status, logs, update).

import type { AppConfig } from "../core/config.ts";
import type { EngineStatus, PortConflict } from "../core/contract.ts";
import type { UpdatePlan } from "../core/update.ts";
import { redactText } from "../core/redact.ts";
import type { DoctorReport } from "../commands/doctor.ts";
import type { SetupStep } from "../commands/setup.ts";
import type { PortChangeNotice } from "../serve/port-assign.ts";
import { portChangeAlert } from "./port-change-alert.ts";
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
    const detail = status === "error" ? step.error ?? step.detail : status === "pending" && step.command ? step.command : step.detail;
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
  const parts = line.match(/^(\S+) \[([^\]]+)\] (.*)$/);
  const message = redactText(parts ? parts[3] : line);
  const level: LogEntry["level"] = /\b(error|failed|fatal|exception)\b/i.test(message) ? "error" : /\bwarn(ing)?\b/i.test(message) ? "warn" : "info";
  return { ts: parts ? parts[1] : "", level, source: parts ? parts[2] : "gbrain-dock", message };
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
  };
}

const OLLAMA_STATE: Record<NonNullable<EngineStatus["ollama"]["state"]>, { health: ServiceHealth; detail: string }> = {
  running: { health: "running", detail: m("engine-mappers.07") },
  external: { health: "running", detail: m("engine-mappers.08") },
  starting: { health: "degraded", detail: m("engine-mappers.09") },
  stopped: { health: "stopped", detail: m("engine-mappers.10") },
  failed: { health: "error", detail: m("engine-mappers.11") },
};

/** Ollama health; the managed state (ollama.manage) is finer than reachability when the engine reports it. */
export function ollamaComponent(ollama: EngineStatus["ollama"]): Pick<ComponentStatus, "health" | "detail"> {
  if (ollama.managed && ollama.state && OLLAMA_STATE[ollama.state]) return { ...OLLAMA_STATE[ollama.state] };
  return ollama.reachable ? { health: "running", detail: m("engine-mappers.12") } : { health: "stopped", detail: m("engine-mappers.13") };
}

export function mapEngineStatus(status: EngineStatus, config: AppConfig, logs: string[], serverStartedAt: string | null, now: Date, portChange: PortChangeNotice | null = null): SystemStatus {
  const server = status.server;
  const health = SERVER_HEALTH[server.state] ?? "error";
  const components: ComponentStatus[] = [
    {
      id: "gbrain",
      name: m("engine-mappers.14"),
      health,
      detail: server.lastError ? `${server.state}: ${redactText(server.lastError)}` : `${server.state}${server.version ? ` (gbrain ${server.version})` : ""}`,
      endpoint: `http://${config.bind}:${server.port}/mcp`,
    },
    {
      id: "ollama",
      name: "Ollama",
      ...ollamaComponent(status.ollama),
      endpoint: config.ollama.url,
    },
    {
      id: "embedding",
      name: `${m("engine-mappers.15", { embeddingModel: config.ollama.embeddingModel })}`,
      health: status.ollama.model ? "running" : status.ollama.reachable ? "degraded" : "stopped",
      detail: status.ollama.model ? m("engine-mappers.16") : status.ollama.reachable ? `${m("engine-mappers.17")}${config.ollama.embeddingModel}` : m("engine-mappers.18"),
    },
    {
      id: "workhorse",
      name: m("engine-mappers.llm"),
      health: status.apiKey.stored ? "running" : "degraded",
      detail: status.apiKey.stored ? m("engine-mappers.19") : m("engine-mappers.20"),
      endpoint: config.ai.baseUrl,
    },
  ];
  const started = server.state === "running" && serverStartedAt ? Date.parse(serverStartedAt) : NaN;
  return {
    dockVersion: status.version,
    gbrainRef: server.version ?? config.gbrain.pinnedRef,
    uptimeSec: Number.isFinite(started) ? Math.max(0, Math.floor((now.getTime() - started) / 1000)) : 0,
    pid: server.pid,
    serverState: health,
    onboardingCompleted: status.apiKey.stored,
    components,
    logs: logs.map(parseLogLine),
    alert: portConflictAlert((server as { conflict?: PortConflict | null }).conflict) ?? portChangeAlert(portChange),
  };
}

export function mapUpdatePlan(plan: UpdatePlan, auto: boolean, checkedAt: string): UpdateState {
  return {
    currentVersion: plan.current,
    latestVersion: plan.latest?.version ?? "-",
    hasUpdate: plan.action === "update",
    auto,
    channel: "stable",
    source: plan.feedUrl,
    lastCheckedAt: checkedAt,
    status: plan.action === "update" ? "idle" : "up_to_date",
    progressPct: 0,
    releaseNotes: plan.latest ? `channel ${plan.latest.channel}, published ${plan.latest.publishedAt}` : "",
  };
}
