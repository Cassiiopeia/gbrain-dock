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
  const holder = conflict.holder === "gbrain" ? `pgb가 시작하지 않은 다른 gbrain 서버${conflict.holderVersion ? ` (${conflict.holderVersion})` : ""}` : "다른 프로그램";
  const free = conflict.suggestedPort ? `빈 포트 ${conflict.suggestedPort}` : "빈 포트";
  return {
    title: `gbrain 포트 ${conflict.port} 사용 중 (다른 프로그램)`,
    detail: `포트 ${conflict.port}을(를) ${holder}이(가) 쓰고 있어 gbrain 서버를 시작하지 않았습니다. pgb는 그 프로그램을 종료하지 않습니다. 설정 화면에서 gbrain 서버 포트를 ${free}로 바꾸거나 아래 명령을 실행한 뒤 pgb를 다시 시작하세요.`,
    command: conflict.fix,
  };
}

const OLLAMA_STATE: Record<NonNullable<EngineStatus["ollama"]["state"]>, { health: ServiceHealth; detail: string }> = {
  running: { health: "running", detail: "응답함 (pgb가 관리)" },
  external: { health: "running", detail: "응답함 (pgb가 시작하지 않은 Ollama)" },
  starting: { health: "degraded", detail: "시작 중" },
  stopped: { health: "stopped", detail: "중지됨" },
  failed: { health: "error", detail: "시작 실패 (로그: ollama)" },
};

/** Ollama health; the managed state (ollama.manage) is finer than reachability when the engine reports it. */
export function ollamaComponent(ollama: EngineStatus["ollama"]): Pick<ComponentStatus, "health" | "detail"> {
  if (ollama.managed && ollama.state && OLLAMA_STATE[ollama.state]) return { ...OLLAMA_STATE[ollama.state] };
  return ollama.reachable ? { health: "running", detail: "응답함" } : { health: "stopped", detail: "응답 없음" };
}

export function mapEngineStatus(status: EngineStatus, config: AppConfig, logs: string[], serverStartedAt: string | null, now: Date, portChange: PortChangeNotice | null = null): SystemStatus {
  const server = status.server;
  const health = SERVER_HEALTH[server.state] ?? "error";
  const components: ComponentStatus[] = [
    {
      id: "gbrain",
      name: "gbrain 서버",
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
      name: `임베딩 모델 (${config.ollama.embeddingModel})`,
      health: status.ollama.model ? "running" : status.ollama.reachable ? "degraded" : "stopped",
      detail: status.ollama.model ? "준비됨" : status.ollama.reachable ? `없음: ollama pull ${config.ollama.embeddingModel}` : "Ollama 응답 없음",
    },
    {
      id: "workhorse",
      name: "Workhorse AI",
      health: status.apiKey.stored ? "running" : "degraded",
      detail: status.apiKey.stored ? "API Key 저장됨 (연결 확인은 doctor)" : "API Key 미저장",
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
