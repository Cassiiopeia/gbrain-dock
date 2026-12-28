// Data mapping, HTML rendering and button actions for the dashboard component rows and the install/connection check list.

import { icon, statusIcon } from "../icons.js";
import { apiFetch, esc, features, navigateTo, relativeTimeHtml, renderCurrentView, showToast } from "../core.js";
import { t } from "../i18n.js";
import { CONCEPTS } from "./concepts.js";

const SLOW_AI_MS = 3000;
const OPTIONAL_ITEMS = new Set(["ollama", "ollama-model"]);

/** Pairs engine components with always-on check items (the same target is never shown twice). */
const PAIRED_ITEM = { gbrain: "serve", ollama: "ollama", embedding: "ollama-model", llm: "api-key" };

// The only status words a row can show; everything more specific is the value line under it
const HEALTH_STATUS = { running: "healthy", degraded: "attention", error: "problem", stopped: "off", maintenance: "progress" };
const STATUS_PILL = { healthy: "pill-ok", attention: "pill-warn", problem: "pill-err", progress: "pill-info", waiting: "pill-info", onHold: "pill-warn", off: "pill-muted" };
const MAX_CARD_LINES = 2;
const CARD_TONE = { running: "", degraded: "comp-card-warn", error: "comp-card-err", stopped: "comp-card-warn" };

/** Component id to icon name. Unknown ids use the gbrain icon. */
function componentIconName(id) {
  return ["gbrain", "ollama", "embedding", "llm", "harness", "folders", "summary", "install"].includes(id) ? id : "gbrain";
}

/** Component icon SVG (size 18). */
export function componentIcon(id) {
  return icon(componentIconName(id), { size: 18 });
}

/** Square icon-only button. The name is always provided via aria-label and tooltip (title). */
export function actionButton({ iconName, ariaLabel, cls = "", attrs = "" }) {
  return `<button class="btn btn-icon btn-xs ${cls}" type="button" ${attrs} aria-label="${esc(ariaLabel)}" title="${esc(ariaLabel)}">${icon(iconName, { size: 15 })}</button>`;
}

/** Keeps the last AI connection test result when leaving and returning to the dashboard. */
let lastLlmCheck = null;

function effectiveLlm(component) {
  if (!lastLlmCheck) return component;
  const { ok, latencyMs, checkedAt, error } = lastLlmCheck;
  const health = !ok ? "error" : latencyMs >= SLOW_AI_MS ? "degraded" : "running";
  const detail = !ok ? t("statusRows.notConnected") : latencyMs >= SLOW_AI_MS ? t("statusRows.slowResponse") : t("statusRows.connected");
  return { ...component, health, detail, note: !ok && error ? error : component.note, latencyMs, checkedAt };
}

/** Replaces known engine messages with plain wording. */
const KNOWN_DETAIL = [
  [/gbrain server failed:\s*/g, ""],
  [/gbrain is not installed[^·]*/gi, () => t("statusRows.gbrainNotInstalled") + " "],
  [/not stored: enter it on the onboarding page/gi, () => t("statusRows.keyNotStored")],
];

function cleanDetail(detail) {
  let text = String(detail ?? "").replace(/\s*\([^)]*doctor[^)]*\)/gi, "").replace(/\s*\(run: [^)]*\)/gi, "");
  for (const [pattern, replacement] of KNOWN_DETAIL) text = text.replace(pattern, replacement);
  const parts = text.split(" · ").map((part) => part.trim()).filter(Boolean);
  return [...new Set(parts)].join(" · ");
}

function componentMetric(component) {
  const parts = [];
  if (component.latencyMs !== undefined) parts.push(`${component.latencyMs}ms`);
  if (component.note) parts.push(cleanDetail(component.note));
  return parts.filter(Boolean).join(" · ");
}

/** Card fix buttons cover only concrete actions such as key, connection and start. Server start/restart and install/repair live in the hero only. */
function componentFix(component, health) {
  if (health === "running") return null;
  if (component.id === "llm") return "key";
  if (component.id === "ollama") return features.ollamaControl && component.actions?.start ? "ollama-start" : null;
  return null;
}

function componentRow(rawComponent, item) {
  const component = rawComponent.id === "llm" ? effectiveLlm(rawComponent) : rawComponent;
  const itemProblem = item && !item.ok ? cleanDetail(item.detail) : "";
  const metric = componentMetric(component);
  // The check item often repeats the row's own reason behind a prefix: say it once
  const isRepeated = metric.includes(itemProblem) || (metric !== "" && itemProblem.includes(metric));
  const note = [metric, isRepeated ? "" : itemProblem].filter(Boolean).join(" · ");
  const health = itemProblem && component.health === "running" ? "degraded" : component.health;
  return {
    id: component.id,
    name: component.name,
    health,
    state: component.detail,
    note: note || cleanDetail(component.endpoint),
    lines: [esc(note || cleanDetail(component.endpoint)), component.id === "llm" && component.checkedAt ? t("statusRows.checkedAt", { time: relativeTimeHtml(component.checkedAt) }) : ""],
    tooltip: [component.note, component.endpoint].filter(Boolean).join(" · "),
    fix: componentFix(component, health),
    stop: component.id === "ollama" && features.ollamaControl && Boolean(component.actions?.stop),
  };
}

const ITEM_FIX = { "api-key": "key", harness: "harness", autostart: "autostart", database: "database" };

function itemRow(healthItem) {
  const optional = OPTIONAL_ITEMS.has(healthItem.id);
  if (healthItem.isOffByUser) return offRow({ id: healthItem.id, name: healthItem.label, note: cleanDetail(healthItem.detail) });
  return {
    id: healthItem.id,
    name: healthItem.label,
    health: healthItem.ok ? "running" : optional ? "degraded" : "error",
    state: healthItem.ok ? t("statusRows.stateOk") : optional ? t("statusRows.stateInactive") : t("statusRows.stateNeedsCheck"),
    note: cleanDetail(healthItem.detail),
    tooltip: cleanDetail(healthItem.detail),
    fix: healthItem.ok ? null : healthItem.isConfigDamaged ? "backups" : (ITEM_FIX[healthItem.id] ?? null),
    stop: false,
  };
}

/** Off because the person turned the database off: not a problem, and one press turns it on. */
export function offRow(row) {
  const note = row.note === t("database.private.offByUser") ? "" : row.note;
  return { ...row, health: "stopped", soft: true, isOffByUser: true, state: t("database.private.offByUser"), note, lines: [esc(note)], tooltip: note, fix: "database-on", stop: false };
}

/** `core`: components listed as dashboard rows, `extra`: check items grouped into the install/connection card. */
export function buildRows(status, health) {
  const items = new Map((health?.items ?? []).map((item) => [item.id, item]));
  const used = new Set();
  const core = (status?.components ?? []).map((component) => {
    const pairedItem = items.get(PAIRED_ITEM[component.id]);
    if (pairedItem) used.add(pairedItem.id);
    // The check asks for the app's own server, which is off on purpose while another one answers on the port
    return componentRow(component, component.id === "gbrain" && status.isServerReachedOnly ? undefined : pairedItem);
  });
  const harnessItem = items.get("harness");
  if (harnessItem) {
    used.add("harness");
    core.push(itemRow(harnessItem));
  }
  const extra = [...items.values()].filter((healthItem) => !used.has(healthItem.id)).map(itemRow);
  return { core, extra };
}

const FIX_ICON = { "ollama-start": "play", key: "wrench", harness: "wrench", autostart: "wrench", "database-on": "play" };

function fixButton(row) {
  return actionButton({ iconName: FIX_ICON[row.fix] ?? "wrench", ariaLabel: t("statusRows.fixItem", { name: row.name }), cls: "btn-primary", attrs: `data-row-fix="${esc(row.fix)}"` });
}

/** The menu a person opened: kept while the status is read again every few seconds. */
let openMenuId = null;
/** Rows that were problems in the last paint: only a newly broken row opens with motion. */
let problemRowIds = new Set();

document.addEventListener("click", (event) => {
  // A picked action closes its menu; a press elsewhere closes the others
  const picked = event.target.closest?.(".row-menu-list button");
  const inside = picked ? null : event.target.closest?.(".row-menu");
  for (const menu of document.querySelectorAll(".row-menu[open]")) if (menu !== inside) menu.open = false;
  // Forgotten at once: the refresh may redraw the row before the toggle event arrives
  if (picked) openMenuId = null;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") for (const menu of document.querySelectorAll(".row-menu[open]")) menu.open = false;
});
document.addEventListener("toggle", (event) => {
  const menu = event.target;
  if (!menu.matches?.(".row-menu")) return;
  if (menu.open) openMenuId = menu.dataset.menu;
  else if (openMenuId === menu.dataset.menu && menu.isConnected) openMenuId = null;
}, true);

const actionText = (action, cls) => `<button class="btn btn-sm ${cls}" type="button" ${action.attrs}>${esc(action.label)}</button>`;

/** The ways out of a row: its fix, its own page, stop, restart and the logs. */
function rowActions(row, extraActions, isProblem) {
  const fix = row.fix ? [{ label: t(`statusRows.fix_${row.fix}`), attrs: `data-row-fix="${esc(row.fix)}"` }] : [];
  const restart = isProblem && row.id === "gbrain" && !row.fix ? [{ label: t("statusRows.restart"), attrs: `data-row-restart="${row.health === "stopped" ? "start" : "restart"}"` }] : [];
  const stop = row.stop ? [{ label: t("statusRows.stopItem", { name: row.name }), attrs: `data-row-stop="${esc(row.id)}"` }] : [];
  const check = row.id === "llm" ? [{ label: t("statusRows.testAiConnection"), attrs: `data-row-check="${esc(row.id)}"` }] : [];
  const logs = { label: t("statusRows.viewLogs"), attrs: 'data-nav-view="logs"' };
  return { outside: isProblem ? [...fix, ...restart, ...extraActions, logs] : [], menu: isProblem ? [...stop, ...check] : [...extraActions, ...fix, ...stop, ...check, logs] };
}

/** One row: name, main value, status word, one menu. A row that needs attention is open, with its way out outside the menu. */
export function dashboardRowHtml(row, { extraActions = [] } = {}) {
  const toneCls = row.isOffByUser ? "" : (CARD_TONE[row.health] ?? "");
  const isProblem = toneCls !== "";
  const concept = row.concept ? CONCEPTS[row.concept] : null;
  const iconHtml = concept ? icon(concept.icon, { size: 18 }) : componentIcon(row.id);
  const status = row.status ?? HEALTH_STATUS[row.health] ?? "off";
  const statusText = t(`status.${status}`);
  const value = row.state && row.state !== statusText ? row.state : "";
  const lines = (row.lines ?? [esc(row.note)]).filter(Boolean).slice(0, MAX_CARD_LINES);
  const summary = value ? esc(value) : (lines[0] ?? "");
  const details = value ? lines : lines.slice(1);
  const { outside, menu } = rowActions(row, extraActions, isProblem);
  const isNewProblem = isProblem && !problemRowIds.has(row.id);
  if (isProblem) problemRowIds.add(row.id);
  else problemRowIds.delete(row.id);
  return `
    <li class="dash-row ${toneCls}${concept ? ` concept-${row.concept}` : ""}" data-card="${esc(row.id)}" tabindex="-1">
      <div class="dash-row-line">
        <span class="comp-icon ${concept ? "concept-icon" : ""}" aria-hidden="true">${iconHtml}</span>
        <h3 class="comp-title"${concept ? ` title="${esc(concept.about)}"` : ""}>${esc(row.name)}</h3>
        <div class="dash-row-value" title="${esc(row.tooltip || row.note)}">${summary}</div>
        <span class="pill ${STATUS_PILL[status]}">${statusIcon(row.health)}<span>${esc(statusText)}</span></span>
        ${menu.length ? `<details class="row-menu" data-menu="${esc(row.id)}" ${openMenuId === row.id ? "open" : ""}>
          <summary class="btn btn-icon btn-xs btn-ghost" aria-label="${esc(t("statusRows.more", { name: row.name }))}" title="${esc(t("statusRows.more", { name: row.name }))}">${icon("more", { size: 16 })}</summary>
          <div class="row-menu-list">${menu.map((action) => actionText(action, "btn-ghost")).join("")}</div>
        </details>` : "<span></span>"}
      </div>
      ${isProblem ? `<div class="dash-row-detail ${isNewProblem ? "is-new" : ""}">
        ${details.map((line) => `<div class="muted">${line}</div>`).join("")}
        <div class="dash-row-actions">${outside.map((action, index) => actionText(action, index === 0 ? "btn-primary" : "")).join("")}</div>
      </div>` : ""}
    </li>`;
}

/** Builds the HTML of a small check row inside the collapsible install/connection card. */
export function rowHtml(row) {
  return `
    <li class="status-chip ${row.health !== "running" && !row.isOffByUser ? "status-chip-problem" : ""}" data-row="${esc(row.id)}">
      <div class="status-chip-main">
        ${statusIcon(row.health)}
        <span class="status-chip-name">${esc(row.name)}</span>
        <span class="status-chip-state">${esc(row.state)}</span>
        ${row.note ? `<span class="muted status-chip-note" title="${esc(row.tooltip || row.note)}">${esc(row.note)}</span>` : ""}
      </div>
      <div class="status-chip-actions">
        ${row.fix ? fixButton(row) : ""}
      </div>
    </li>`;
}

async function checkLlm() {
  const checkedAt = new Date().toISOString();
  try {
    const llm = await apiFetch("/api/llm");
    const result = await apiFetch("/api/llm/test", { method: "POST", body: JSON.stringify({ provider: llm.provider, baseUrl: llm.baseUrl, model: llm.model, claudeBin: llm.claudeBin }) });
    const testResult = { ok: result.ok, latencyMs: result.ms, error: result.ok ? null : result.detail };
    lastLlmCheck = { ok: Boolean(testResult.ok), latencyMs: testResult.latencyMs ?? 0, checkedAt, error: testResult.ok ? null : testResult.error || t("statusRows.connectionFailed") };
    showToast(testResult.ok ? t("statusRows.aiConnectionOk", { ms: testResult.latencyMs }) : t("statusRows.aiConnectionFailed", { error: testResult.error || t("statusRows.errorFallback") }), testResult.ok ? "ok" : "err");
  } catch (error) {
    lastLlmCheck = { ok: false, latencyMs: 0, checkedAt, error: error.message };
    showToast(error.message, "err");
  }
  await renderCurrentView();
}

async function control(path, action, done) {
  try {
    await apiFetch(path, { method: "POST", body: JSON.stringify({ action }) });
    showToast(done);
  } catch (error) {
    showToast(error.message, "err");
  }
  await renderCurrentView();
}

/** Handles button clicks in the dashboard rows and the check list. */
export async function handleRowClick(button) {
  if (button.dataset.rowCheck) return checkLlm();
  const restart = button.dataset.rowRestart;
  if (restart) return control("/api/server/control", restart, t("dashboard.serverActionDone", { action: t(restart === "start" ? "dashboard.actionStart" : "dashboard.actionRestart") }));
  if (button.dataset.rowStop === "ollama") return control("/api/ollama/control", "stop", t("statusRows.ollamaStopped"));
  const fix = button.dataset.rowFix;
  if (fix === "key") return navigateTo("settings", { focusId: "llm-form" });
  if (fix === "harness") return navigateTo("harnesses");
  if (fix === "autostart") return navigateTo("settings", { focusId: "set-autostart" });
  if (fix === "backups") return navigateTo("settings", { focusId: "set-nav-backup" });
  // The reason and "Try again" are on the database card
  if (fix === "database") return navigateTo("settings", { focusId: "set-sec-database" });
  if (fix === "database-on") {
    try {
      await apiFetch("/api/database/private/start", { method: "POST", body: "{}" });
    } catch (error) {
      showToast(error.message, "err");
    }
    return renderCurrentView();
  }
  if (fix === "ollama-start") return control("/api/ollama/control", "start", t("statusRows.ollamaStarted"));
}
