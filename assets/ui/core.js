// Shared helpers for the web UI views: API calls, toasts, the modal, the theme, first-run state and formatting.

import { icon } from "./icons.js";
import { LOCALE, t } from "./i18n.js";
import { session, showReopenNotice } from "./session.js";
import { fetchRepeatedWhileRefused, limitedSignal, loadError, READ_TIMEOUT_MS } from "./read-limit.js";

const TOKEN_HEADER = document.querySelector('meta[name="gbrain-dock-token-header"]')?.getAttribute("content") || "X-GBRAIN-DOCK-Token";

export const UNAVAILABLE_TEXT = t("core.01");

export let features = { mode: "mock", serveStop: true, ollamaControl: true, ingest: true, summarySchedule: true, worklogs: true, updateChannel: true };

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function fmtTime(iso) {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(LOCALE, { hour12: false });
}

const RELATIVE_UNITS = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
const RELATIVE_REFRESH_MS = 30000;

/** "18 minutes ago"; under a minute is "now". Logs and deadlines keep fmtTime. */
export function fmtRelative(iso) {
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
  if (!iso || Number.isNaN(seconds)) return "-";
  const format = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
  const unit = RELATIVE_UNITS.find(([, size]) => Math.abs(seconds) >= size);
  return unit ? format.format(Math.round(seconds / unit[1]), unit[0]) : format.format(0, "second");
}

/** Relative time with the exact time as a tooltip; the text is refreshed while the screen stays open. */
export function relativeTimeHtml(iso) {
  return `<time data-relative datetime="${esc(iso ?? "")}" title="${esc(fmtTime(iso))}">${esc(fmtRelative(iso))}</time>`;
}

if (typeof document !== "undefined") {
  setInterval(() => {
    for (const time of document.querySelectorAll("time[data-relative]")) time.textContent = fmtRelative(time.dateTime);
  }, RELATIVE_REFRESH_MS);
}

/** Locale-grouped integer ("1,234"). */
export function fmtNumber(value) {
  return Number(value ?? 0).toLocaleString(LOCALE);
}

/** Rough time of the first index (import and search preparation) from the document count; an estimate from measured speed. */
export function estimateIndexText(docCount) {
  if (!docCount || docCount <= 0) return "";
  const minutes = Math.max(1, Math.round((docCount * 0.9) / 60));
  return minutes >= 90 ? t("core.estimateHours", { n: (minutes / 60).toFixed(1) }) : t("core.estimateMinutes", { n: minutes });
}

export function fmtUptime(totalSeconds) {
  if (!totalSeconds || totalSeconds <= 0) return "-";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}${t("core.02", { minutes })}` : minutes > 0 ? `${minutes}${t("core.03", { seconds })}` : `${seconds}${t("core.04")}`;
}

export function showToast(message, kind = "ok") {
  const root = document.getElementById("toast-root");
  const toast = document.createElement("div");
  toast.className = `toast ${kind}`;
  toast.innerHTML = icon(kind === "err" ? "statusErr" : kind === "ok" ? "statusOk" : "statusInfo", { size: 16 });
  const text = document.createElement("span");
  text.textContent = message;
  toast.appendChild(text);
  root.appendChild(toast);
  // Fade out just before it goes
  setTimeout(() => toast.classList.add("is-leaving"), 3350);
  setTimeout(() => toast.remove(), 3500);
}

/** Copies text to the clipboard, with a fallback for pages the Clipboard API refuses. */
export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Clipboard API failed (e.g. non-secure context or denied); fall back to execCommand.
    }
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error(t("core.05"));
}

/** Product name the server wrote into the page (one place to rename it: src/core/product.ts). */
export function productName() {
  return document.querySelector(".brand-title")?.textContent?.trim() || "gbrain";
}

/**
 * Calls the engine API. Reads (GET) end within READ_TIMEOUT_MS: a refused connection (the engine restarting) is repeated
 * a few times with growing waits inside that time, a hang ends with code "timeout". `timeoutMs` overrides the limit.
 */
export async function apiFetch(path, options = {}) {
  const { timeoutMs, ...fetchOptions } = options;
  const method = (fetchOptions.method ?? "GET").toUpperCase();
  const headers = { ...(fetchOptions.headers ?? {}), [TOKEN_HEADER]: await session };
  const isRead = method === "GET" || method === "HEAD";
  if (!isRead) {
    headers["Content-Type"] = "application/json";
  }
  const limitMs = timeoutMs ?? (isRead ? READ_TIMEOUT_MS : null);
  const limit = limitMs ? limitedSignal(fetchOptions.signal, limitMs) : null;
  const signal = limit ? limit.signal : fetchOptions.signal;
  const startedAt = Date.now();
  try {
    const response = await fetchRepeatedWhileRefused(path, { ...fetchOptions, method, headers, signal }, { isRead, limitMs, startedAt, limit });
    const payload = await response.json();
    if (payload.code === "unauthorized") showReopenNotice();
    if (!response.ok || !payload.ok) {
      // `original`: the sentence without the general line, for a screen that already says its own
      throw Object.assign(loadError(payload.code, payload.code === "not_available" ? `${UNAVAILABLE_TEXT} (${payload.error})` : payload.error || `${t("core.06", { status: response.status })}`), { original: payload.original });
    }
    return payload.data;
  } catch (error) {
    // The body can also hang or be cut by the limit
    if (limit?.isTimedOut() && error.code !== "timeout") throw loadError("timeout", t("loader.timeout", { seconds: Math.round(limitMs / 1000) }));
    throw error;
  } finally {
    limit?.release();
  }
}

/** Size as "3.2 MB". */
export function fmtBytes(bytes) {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes === 0) return "0 KB";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Saves a file the engine streams (POST `path`): the browser's download, named by the answer's Content-Disposition. */
export async function downloadFromApi(path) {
  const response = await fetch(path, { method: "POST", headers: { [TOKEN_HEADER]: await session, "Content-Type": "application/json" }, body: "{}" });
  if (!response.ok) {
    const failed = await response.json().catch(() => null);
    throw new Error(failed?.error || t("core.06", { status: response.status }));
  }
  const blob = await response.blob();
  const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "download.zip";
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  return { filename, size: blob.size };
}

/** Sends a mutating request, then toasts and re-renders; a failure is shown as an error toast unless onError handles it (returns true). */
export async function runAction(path, { method = "POST", body = "{}", successMessage, onSuccess, onError } = {}) {
  try {
    const data = await apiFetch(path, { method, body });
    onSuccess?.(data);
    showToast(typeof successMessage === "function" ? successMessage(data) : successMessage);
    await renderCurrentView();
  } catch (error) {
    // onError returns true when it handled the failure itself (a question to the user instead of a toast)
    if (onError?.(error)) return;
    // Event handlers have no caller to report to: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}

export async function loadFeatures() {
  try {
    features = await apiFetch("/api/features");
  } catch {
    // keep defaults; each call still reports not_available on its own
  }
}

const HEALTH_META = {
  running: { label: t("core.07"), cls: "pill-ok" },
  stopped: { label: t("core.08"), cls: "pill-muted" },
  degraded: { label: t("core.09"), cls: "pill-warn" },
  error: { label: t("core.10"), cls: "pill-err" },
  maintenance: { label: t("core.maintenance"), cls: "pill-info" },
  starting: { label: t("core.starting"), cls: "pill-info" },
  setup: { label: t("core.setup"), cls: "pill-info" },
  joinOnly: { label: t("core.teamStore"), cls: "pill-ok" },
  keptAsIs: { label: t("core.keptAsIs"), cls: "pill-ok" },
  keptBroken: { label: t("core.keptBroken"), cls: "pill-err" },
  restore: { label: t("core.restoreNeeded"), cls: "pill-err" },
};

export function formatVersionText(version) {
  if (!version || version.includes("__GBRAIN_DOCK_VERSION__")) return t("core.11");
  return version.startsWith("v") ? version : `v${version}`;
}

/** `maintenance`: a stopped server during an automatic run shows as "Running automatically", not as a fault. */
export function updateTopStatus(status, { maintenance = false } = {}) {
  if (!status) return;
  const dot = document.getElementById("brand-dot");
  if (dot) dot.className = `brand-status ${status.isRestoreNeeded ? "error" : status.keptAsIs ? (status.keptAsIs.problem ? "error" : "running") : status.isJoinOnly ? "running" : maintenance ? "maintenance" : status.serverState}`;
  const verText = formatVersionText(status.dockVersion);
  const verEl = document.getElementById("sidebar-version");
  if (verEl) verEl.textContent = verText;
  document.title = status.dockVersion ? `${productName()} ${t("core.12", { verText })}` : `${productName()} ${t("core.13")}`;
  const pill = document.getElementById("server-pill");
  if (pill) {
    const meta = status.isRestoreNeeded ? HEALTH_META.restore : status.keptAsIs ? (status.keptAsIs.problem ? HEALTH_META.keptBroken : HEALTH_META.keptAsIs) : status.isJoinOnly ? HEALTH_META.joinOnly : maintenance ? HEALTH_META.maintenance : status.onboardingCompleted === false ? HEALTH_META.setup : status.serverStarting ? HEALTH_META.starting : (HEALTH_META[status.serverState] ?? HEALTH_META.stopped);
    pill.className = `pill ${meta.cls}`;
    pill.textContent = meta.label;
  }
}

export function initVersionBadge() {
  const metaVer = document.querySelector('meta[name="gbrain-dock-version"]')?.getAttribute("content") ?? "";
  const verText = formatVersionText(metaVer);
  const verEl = document.getElementById("sidebar-version");
  if (verEl) verEl.textContent = verText;
  if (!metaVer.includes("__GBRAIN_DOCK_VERSION__") && metaVer) {
    document.title = `${productName()} ${t("core.12", { verText })}`;
  }
}

export async function withBusy(button, fn) {
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    return await fn();
  } finally {
    button.disabled = false;
  }
}

export function unavailableNote(text) {
  return `<div class="muted" style="margin-top:6px;">${esc(text)} — ${UNAVAILABLE_TEXT}</div>`;
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const button = document.getElementById("theme-toggle");
  // The icon shows what a click switches to: a moon in the light theme, a sun in the dark one.
  const label = theme === "dark" ? t("core.14") : t("core.15");
  button.innerHTML = icon(theme === "dark" ? "sun" : "moon", { size: 16 });
  button.setAttribute("aria-label", label);
  button.title = label;
}

export function chooseTheme(mode) {
  if (mode === "system") localStorage.removeItem("gbrain-dock-theme");
  else localStorage.setItem("gbrain-dock-theme", mode);
  applyTheme(mode === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : mode);
  const picker = document.getElementById("theme-mode");
  if (picker) picker.value = mode;
}

export function initTheme() {
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", event => {
    if (!localStorage.getItem("gbrain-dock-theme")) applyTheme(event.matches ? "dark" : "light");
  });
  const saved = localStorage.getItem("gbrain-dock-theme");
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  applyTheme(saved || (prefersDark ? "dark" : "light"));
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const currentTheme = document.documentElement.getAttribute("data-theme");
    const chosenTheme = currentTheme === "dark" ? "light" : "dark";
    // Only a click is a choice; without one the app keeps following the system theme.
    chooseTheme(chosenTheme);
  });
}

let lastFocusedBeforeModal = null;

export function openModal({ title, bodyHtml, footerButtons = [] }) {
  lastFocusedBeforeModal = document.activeElement;
  const backdrop = document.getElementById("modal-backdrop");
  document.getElementById("modal-title").textContent = title;
  document.getElementById("modal-body").innerHTML = bodyHtml;
  const footer = document.getElementById("modal-footer");
  footer.innerHTML = "";
  for (const spec of footerButtons) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn ${spec.cls ?? ""}`;
    button.textContent = spec.label;
    button.addEventListener("click", spec.onClick);
    footer.appendChild(button);
  }
  backdrop.classList.remove("hidden");
  document.getElementById("modal-close")?.focus();
}

let viewRenderer = async () => {};
let viewNavigator = (view) => {
  location.hash = `#${view}`;
};
let onboardingDoneState = null;

const FIRST_RUN_KEY = "gbrain-dock-first-run";

/** The first-run step after the install ("docs", "sessions"), or null when none is left. Remembered by this browser only. */
export function firstRunStep() {
  return localStorage.getItem(FIRST_RUN_KEY);
}

function paintOnboardingNav() {
  if (onboardingDoneState === null) return;
  const entry = document.querySelector(".nav-onboarding");
  entry?.classList.toggle("hidden", onboardingDoneState && !firstRunStep());
  // Only optional steps are left: the entry stays, the "Needed" badge goes
  entry?.classList.toggle("is-optional", onboardingDoneState);
}

/** Moves the step. null ends it (skipping included); once the install is done the setup menu entry goes away. */
export function setFirstRunStep(step) {
  if (step) localStorage.setItem(FIRST_RUN_KEY, step);
  else localStorage.removeItem(FIRST_RUN_KEY);
  paintOnboardingNav();
}

/** Starts the first-run steps on a new install (no language model yet); an install that already worked is left alone. */
export function beginFirstRun() {
  if (firstRunStep() === null) setFirstRunStep("docs");
}

/** Keeps the sidebar setup entry and the dashboard banner in step with the onboarding state. */
export function syncOnboardingNav(done) {
  onboardingDoneState = Boolean(done);
  paintOnboardingNav();
  const banner = document.getElementById("dash-onboarding");
  if (banner && onboardingDoneState) banner.innerHTML = "";
}

/** A small dot beside the update menu while a new version waits. */
export function updateNavBadge(hasUpdate) {
  const dot = document.getElementById("update-nav-dot");
  if (dot) dot.classList.toggle("hidden", !hasUpdate);
}

/** The router registers itself here so views and actions can re-render without importing it. */
let problemDraft = null;

/** Opens the feedback screen with a bug report started from `draft` ({ title, body }). Nothing is sent. */
export function reportProblem(draft) {
  problemDraft = draft;
  void viewNavigator("feedback");
}

export function takeProblemDraft() {
  const draft = problemDraft;
  problemDraft = null;
  return draft;
}

export function setViewRenderer(render) {
  viewRenderer = render;
}

export function setNavigator(navigate) {
  viewNavigator = navigate;
}

export function navigateTo(view, opts) {
  return viewNavigator(view, opts);
}

export function renderCurrentView() {
  return viewRenderer();
}

export function closeModal() {
  const backdrop = document.getElementById("modal-backdrop");
  if (backdrop.classList.contains("hidden")) return;
  backdrop.classList.add("hidden");
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
    lastFocusedBeforeModal.focus();
  }
  lastFocusedBeforeModal = null;
}
