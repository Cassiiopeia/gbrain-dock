import { UNAVAILABLE_TEXT, apiFetch, esc, features, fmtUptime, runAction, updateTopStatus, withBusy } from "../core.js";
import { healthCardHtml, mountHealthCard } from "./health.js";

const HEALTH_META = {
  running: { label: "실행 중", cls: "pill-ok" },
  stopped: { label: "중지됨", cls: "pill-muted" },
  degraded: { label: "저하됨", cls: "pill-warn" },
  error: { label: "오류", cls: "pill-err" },
};

const SERVER_ACTION_LABEL = {
  start: "시작",
  restart: "재시작",
  stop: "중지",
};

let logLevelFilter = "all";
let lastLogs = [];

function fmtLogTime(ts) {
  if (!ts) return "--:--:--";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts.slice(11, 19) || ts;
  return date.toLocaleTimeString("ko-KR", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function componentCardsHtml(components) {
  return components
    .map((component) => {
      const meta = HEALTH_META[component.health] ?? HEALTH_META.stopped;
      return `
            <div class="card">
              <div class="card-header">
                <span class="card-title">${esc(component.name)}</span>
                <span class="pill ${meta.cls}">${esc(meta.label)}</span>
              </div>
              <div>${esc(component.detail)}</div>
              ${component.endpoint ? `<div class="muted mono" style="margin-top:6px;">${esc(component.endpoint)}</div>` : ""}
              ${component.latencyMs !== undefined ? `<div class="muted" style="margin-top:4px;">응답 ${component.latencyMs}ms</div>` : ""}
            </div>
          `;
    })
    .join("");
}

function serverControlCardHtml(status) {
  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">서버 제어 및 런타임 정보</div>
          <div class="muted" style="margin-top:4px;">
            gbrain-dock <span class="mono">${esc(status.dockVersion)}</span> ·
            gbrain <span class="mono">${esc(status.gbrainRef)}</span> ·
            PID <span class="mono">${status.pid ?? "-"}</span> ·
            가동 시간 <span>${esc(fmtUptime(status.uptimeSec))}</span>
          </div>
        </div>
        <div class="row">
          <button class="btn btn-primary btn-sm" id="srv-start" ${status.serverState === "running" ? "disabled" : ""}>시작</button>
          <button class="btn btn-sm" id="srv-restart">재시작</button>
          <button class="btn btn-danger btn-sm" id="srv-stop" ${status.serverState === "stopped" || !features.serverStartStop ? "disabled" : ""} ${features.serverStartStop ? "" : `title="${UNAVAILABLE_TEXT}"`}>중지</button>
        </div>
      </div>
    </div>`;
}

function logLinesHtml(logs) {
  const filteredLogs = logs.filter((entry) => logLevelFilter === "all" || entry.level === logLevelFilter);
  return filteredLogs.length
    ? filteredLogs
        .slice(-30)
        .map(
          (entry) => `
                <div class="log-line">
                  <span class="log-ts">${esc(fmtLogTime(entry.ts))}</span>
                  <span class="log-lvl-${esc(entry.level)}">[${esc(entry.level.toUpperCase())}]</span>
                  <span class="muted">[${esc(entry.source)}]</span>
                  <span>${esc(entry.message)}</span>
                </div>`,
        )
        .join("")
    : `<div class="muted">표시할 로그가 없습니다.</div>`;
}

function logCardHtml(logs) {
  return `
    <div class="card">
      <div class="card-header">
        <div>
          <span class="card-title">최근 로그</span>
          <span class="muted" style="margin-left:8px;">비밀값 자동 마스킹 적용</span>
        </div>
        <div class="row">
          <select id="log-filter" class="select" aria-label="로그 레벨 필터" style="width:120px;padding:4px 8px;">
            <option value="all" ${logLevelFilter === "all" ? "selected" : ""}>전체</option>
            <option value="info" ${logLevelFilter === "info" ? "selected" : ""}>INFO</option>
            <option value="warn" ${logLevelFilter === "warn" ? "selected" : ""}>WARN</option>
            <option value="error" ${logLevelFilter === "error" ? "selected" : ""}>ERROR</option>
          </select>
        </div>
      </div>
      <div id="dashboard-log-box" class="log-box">
        ${logLinesHtml(logs)}
      </div>
    </div>`;
}

function bindDashboardActions() {
  for (const [id, action] of [
    ["srv-start", "start"],
    ["srv-restart", "restart"],
    ["srv-stop", "stop"],
  ]) {
    const btn = document.getElementById(id);
    btn?.addEventListener("click", () =>
      withBusy(btn, () =>
        runAction("/api/server/control", {
          body: JSON.stringify({ action }),
          successMessage: `서버 ${SERVER_ACTION_LABEL[action] ?? action} 완료`,
        }),
      ),
    );
  }

  document.getElementById("log-filter")?.addEventListener("change", (event) => {
    logLevelFilter = event.target.value;
    const box = document.getElementById("dashboard-log-box");
    if (box) box.innerHTML = logLinesHtml(lastLogs);
  });
}

function alertCardHtml(alert) {
  if (!alert) return "";
  return `
    <div class="card" style="border-color:var(--err);">
      <div class="card-header">
        <span class="card-title">${esc(alert.title)}</span>
        <span class="pill pill-err">조치 필요</span>
      </div>
      <div>${esc(alert.detail)}</div>
      ${alert.command ? `<div class="mono" style="margin-top:6px;">${esc(alert.command)}</div>` : ""}
    </div>`;
}

export async function renderDashboard(root) {
  const status = await apiFetch("/api/status");
  lastLogs = status.logs ?? [];
  updateTopStatus(status);

  root.innerHTML = `
    ${alertCardHtml(status.alert)}
    ${healthCardHtml()}
    <div class="grid-4">
      ${componentCardsHtml(status.components)}
    </div>
    ${serverControlCardHtml(status)}
    ${logCardHtml(status.logs)}
  `;

  bindDashboardActions();
  void mountHealthCard();
}
