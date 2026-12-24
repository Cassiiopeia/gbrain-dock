// Web UI entry: the sidebar router. Each view lives in views/, shared helpers in core.js, loading in loader.js.

import { applyMotion } from "./motion.js";
import { isFeatureOn, loadTrialFeatures, onFeaturesChanged } from "./features.js";
import { mountActivityStrip } from "./views/activity-strip.js";
import { bindTrialKeys, paintTrial } from "./views/feature-trial.js";
import { apiFetch, beginFirstRun, closeModal, firstRunStep, initTheme, initVersionBadge, loadFeatures, setFirstRunStep, setNavigator, setViewRenderer, syncOnboardingNav, updateTopStatus } from "./core.js";
import { createViewContext, errorCard } from "./loader.js";
import { hydrateIcons } from "./icons.js";
import { mountNavSections } from "./views/nav-sections.js";
import { openWhatsNew } from "./views/whats-new.js";
import { initUpdateBanner } from "./update-banner.js";
import { renderBrains } from "./views/brains.js";
import { renderServer, showServerMenu } from "./views/server.js";
import { paintBrainSwitch } from "./views/brains-switch.js";
import { renderDashboard } from "./views/dashboard.js";
import { setupState } from "./views/dashboard-state.js";
import { renderFolders } from "./views/folders.js";
import { renderExistingGbrain } from "./views/existing-gbrain.js";
import { renderFirstSetup } from "./views/first-setup.js";
import { renderGuide, shouldOpenGuide } from "./views/guide.js";
import { renderHarnesses } from "./views/harness.js";
import { maintenanceFrom } from "./views/maintenance-state.js";
import { lastLogsSeen, markLogsSeen, renderLogs } from "./views/logs-view.js";
import { renderMemory } from "./views/memory.js";
import { renderOnboarding } from "./views/onboarding.js";
import { renderSessions } from "./views/sessions.js";
import { renderSettings } from "./views/settings.js";
import { renderFeedback } from "./views/feedback.js";
import { renderUpdate } from "./views/update.js";
import { t } from "./i18n.js";

const VIEW_TITLES = {
  dashboard: t("nav.dashboard"),
  onboarding: t("nav.onboarding"),
  harnesses: t("nav.harnesses"),
  folders: t("nav.folders"),
  logs: t("nav.logs"),
  sessions: t("nav.sessions"),
  memory: t("nav.memory"),
  brains: t("nav.brains"),
  server: t("nav.server"),
  update: t("nav.update"),
  settings: t("nav.settings"),
  feedback: t("nav.feedback"),
  guide: t("guide.title"),
  "first-setup": t("firstSetup.title"),
  "existing-gbrain": t("existingGbrain.title"),
};

/** Names of screens that no longer exist: stored links with these hashes open the screen that took over. */
const VIEW_ALIASES = { capture: "sessions" };

const VIEW_RENDERERS = {
  dashboard: renderDashboard,
  onboarding: renderOnboarding,
  harnesses: renderHarnesses,
  folders: renderFolders,
  logs: renderLogs,
  sessions: renderSessions,
  memory: renderMemory,
  brains: renderBrains,
  server: renderServer,
  update: renderUpdate,
  settings: renderSettings,
  feedback: renderFeedback,
  guide: renderGuide,
  "first-setup": renderFirstSetup,
  "existing-gbrain": renderExistingGbrain,
};

let currentView = "dashboard";
/** Counts renders: an answer that belongs to an older render is discarded. */
let renderToken = 0;
let controller = null;

/**
 * Draws the current view. A navigation (refresh false) switches the content area at once to the view's frame;
 * a refresh (after an action) keeps the view on screen and replaces its cards in place. A navigation also starts at the top of the page.
 */
/** Screens of a first setup or an install: no introduction and no strip over them. */
const SETUP_VIEWS = ["onboarding", "first-setup", "existing-gbrain", "guide"];
/** An introduction also waits out an update or a repair. */
let isBusyInstalling = true;
let isJobRunning = false;
/** A gbrain used as is has nothing of ours running, so no feature is introduced over it. */
let isKeptAsIs = false;

async function refreshBusyInstalling() {
  const [flow, activity, status] = await Promise.all(["/api/onboarding/flow", "/api/activity", "/api/status"].map((path) => apiFetch(path).catch(() => null)));
  const running = (activity?.items ?? []).filter((item) => item.state === "running");
  const isUpdating = running.some((item) => /update/i.test(item.id));
  isJobRunning = running.length > 0;
  isBusyInstalling = !status || status.onboardingCompleted === false || flow?.status === "running" || isUpdating;
  isKeptAsIs = Boolean(status?.keptAsIs);
  paintFeatures();
}

/** The strip, the card or the preview bar for the screen that is showing. */
function paintFeatures() {
  const isSetup = SETUP_VIEWS.includes(currentView);
  const isStripShown = isFeatureOn("activityStrip") && !isSetup && currentView !== "dashboard";
  mountActivityStrip(document.getElementById("activity-strip"), isStripShown);
  // A card waits while a job runs or a dialog is open
  const isDialogOpen = !document.getElementById("modal-backdrop").classList.contains("hidden");
  paintTrial({ canIntroduce: !isSetup && !isKeptAsIs && !isBusyInstalling && !isJobRunning && !isDialogOpen, repaint: paintFeatures });
}

async function renderActiveView({ refresh = false } = {}) {
  const root = document.getElementById("content");
  document.getElementById("page-title").textContent = VIEW_TITLES[currentView] ?? "";
  controller?.abort();
  // A view opened from the menu starts at its top; a refresh keeps where the user is.
  if (!refresh) {
    window.scrollTo(0, 0);
    document.getElementById("view-actions").replaceChildren();
    // Cards rise in on navigation only; the class is dropped soon so later repaints stay still.
    root.classList.add("view-enter");
    setTimeout(() => root.classList.remove("view-enter"), 600);
  }
  paintFeatures();
  const own = new AbortController();
  controller = own;
  const token = ++renderToken;
  const ctx = createViewContext({ root, view: currentView, refresh, signal: own.signal, isCurrent: () => token === renderToken });
  try {
    await VIEW_RENDERERS[currentView]?.(root, ctx);
    // Brains are connected, switched and removed on that screen only.
    if (currentView === "brains") void paintBrainSwitch();
  } catch (error) {
    if (!ctx.alive) return;
    // Any failure while building a view is shown in place of the view instead of a blank page.
    const title = error.code === "not_available" ? t("common.unavailable") : t("common.error");
    root.dataset.view = "";
    root.innerHTML = errorCard(error.message, { title, retryLabel: t("common.retry") });
    root.querySelector("[data-retry]").addEventListener("click", () => void renderActiveView());
    // A screen that covers the window has no sidebar: it needs its own way out
    if (document.body.matches(".guide-open, .first-setup-open")) addLeaveButton(root.querySelector(".card-error"));
  }
}

function addLeaveButton(card) {
  card.insertAdjacentHTML("beforeend", ` <button class="btn btn-sm" type="button" data-leave>${t("guide.close")}</button>`);
  card.querySelector("[data-leave]").addEventListener("click", () => void navigate("dashboard"));
}

const DAY_MS = 86_400_000;
const LOG_DOT_REFRESH_MS = 60_000;

/** The red dot of the log menu: an error was logged since the user last looked at the logs (within the last day). */
async function refreshLogDot() {
  const dot = document.getElementById("logs-nav-dot");
  if (currentView === "logs") {
    dot.classList.add("hidden");
    return;
  }
  try {
    const seen = lastLogsSeen();
    const since = new Date(Math.max(seen ? Date.parse(seen) : 0, Date.now() - DAY_MS)).toISOString();
    const { lastErrorAt } = await apiFetch(`/api/logs/problem?since=${encodeURIComponent(since)}`);
    dot.classList.toggle("hidden", !lastErrorAt);
  } catch {
    // The dot only hints; a failing read leaves it as it was.
  }
}

function selectView(view) {
  if (currentView === "guide" && view !== "guide") refreshSetupStatus();
  currentView = view;
  // The guide and the first setup cover the whole window.
  document.body.classList.toggle("guide-open", view === "guide");
  document.body.classList.toggle("first-setup-open", view === "first-setup" || view === "existing-gbrain");
  // The install screen sets this itself while it covers the window
  if (view !== "onboarding") document.body.classList.remove("install-open");
  document.querySelectorAll(".nav-item").forEach((other) => other.classList.toggle("active", other.dataset.view === view));
  mountNavSections(view);
  if (view === "logs") {
    markLogsSeen();
    document.getElementById("logs-nav-dot").classList.add("hidden");
  } else void refreshLogDot();
}

async function navigate(requested, { focusId } = {}) {
  const view = VIEW_ALIASES[requested] ?? requested;
  if (!Object.hasOwn(VIEW_TITLES, view)) return;
  selectView(view);
  history.replaceState(null, "", `#${view}`);
  await renderActiveView();
  if (focusId) {
    const target = document.getElementById(focusId);
    target?.scrollIntoView({ block: target.matches("section") ? "start" : "center" });
    target?.focus();
  }
}

function hashViewName() {
  const name = location.hash.slice(1);
  return VIEW_ALIASES[name] ?? name;
}

function initNavigation() {
  document.querySelectorAll(".nav-item").forEach((navButton) => {
    navButton.addEventListener("click", () => {
      void navigate(navButton.dataset.view);
    });
  });
  const applyHash = () => {
    const hashView = hashViewName();
    if (Object.hasOwn(VIEW_TITLES, hashView) && hashView !== currentView) {
      selectView(hashView);
      void renderActiveView();
    }
  };
  window.addEventListener("hashchange", applyHash);
  // The launcher opens #onboarding on first run; any view name works as the hash.
  const hashView = hashViewName();
  if (Object.hasOwn(VIEW_TITLES, hashView)) selectView(hashView);

  document.getElementById("quick-refresh").addEventListener("click", () => void renderActiveView({ refresh: true }));
  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("modal-backdrop").addEventListener("click", (event) => {
    if (event.target.id === "modal-backdrop") closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });
}

async function refreshOnboardingSidebar(statusPromise, progressPromise) {
  const [flowRes, healthRes, statusRes, progressRes] = await Promise.allSettled([
    apiFetch("/api/onboarding/flow"),
    apiFetch("/api/health"),
    statusPromise,
    progressPromise,
  ]);
  const flow = flowRes.status === "fulfilled" ? flowRes.value : null;
  const health = healthRes.status === "fulfilled" ? healthRes.value : null;
  const status = statusRes.status === "fulfilled" ? statusRes.value : null;
  const progress = progressRes.status === "fulfilled" ? progressRes.value : null;
  // A new install without a brain yet starts the first-run steps (AI tools, documents, sessions); no model or key is needed.
  if (status?.isJoinOnly) setFirstRunStep(null);
  // A brain waiting to be put back is not a new install
  else if (status?.onboardingCompleted === false && !status.isRestoreNeeded) beginFirstRun();
  if (flow || health || status) syncOnboardingNav(!setupState({ flow, health, status, maintenance: maintenanceFrom(status, progress) }).pending);
}

const VIEW_REQUEST_POLL_MS = 2000;

/** The tray menu asks for a screen (feedback) while this window is already open: go there. */
/** Version this page was served with (null in a dev run where the server did not fill it in). */
const pageVersion = (() => {
  const content = document.querySelector('meta[name="gbrain-dock-version"]')?.getAttribute("content") ?? "";
  return content && !content.includes("__GBRAIN_DOCK_VERSION__") ? content : null;
})();
const RELOAD_GUARD_KEY = "gbrain-dock-reloaded-at";
const RELOAD_GUARD_MS = 30_000;

/** Reloads at most once per 30 s, so a server that keeps failing cannot cause a reload loop. */
function reloadPageOnce() {
  const lastReload = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
  if (Date.now() - lastReload < RELOAD_GUARD_MS) return;
  sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  location.reload();
}

async function followViewRequest() {
  try {
    const { view, dockVersion } = await apiFetch("/api/ui/requested-view");
    // A newer program replaced the server: this page's scripts and token belong to the old one
    if (pageVersion && dockVersion && dockVersion !== pageVersion) return reloadPageOnce();
    if (view) void navigate(view);
  } catch (error) {
    // After a restart the old token is refused; a reload brings the new page with its token
    if (error.code === "unauthorized") reloadPageOnce();
  }
}

setInterval(() => void refreshLogDot(), LOG_DOT_REFRESH_MS);
setInterval(() => void followViewRequest(), VIEW_REQUEST_POLL_MS);
void refreshLogDot();
setViewRenderer(() => renderActiveView({ refresh: true }));
setNavigator(navigate);
initTheme();
// A failed read leaves the system setting in charge, so it is not reported
void apiFetch("/api/settings").then((settings) => applyMotion(settings.motion)).catch(() => {});
hydrateIcons();
initVersionBadge();
const whatsNewButton = document.getElementById("sidebar-whats-new");
whatsNewButton.textContent = t("whatsNew.title");
whatsNewButton.addEventListener("click", () => void openWhatsNew());
initNavigation();
const STARTING_STATUS_POLL_MS = 3000;
let startingStatusTimer = null;
let isServerStarting = false;

/** While the server is still starting the status is read again, so the header does not keep saying so after it runs. */
function followServerStart(isStarting) {
  isServerStarting = isStarting;
  clearTimeout(startingStatusTimer);
  if (isStarting) startingStatusTimer = setTimeout(refreshSetupStatus, STARTING_STATUS_POLL_MS);
}

// Joining a team changes both the top status and the local setup steps.
function refreshSetupStatus() {
  const statusPromise = apiFetch("/api/status");
  const progressPromise = apiFetch("/api/maintenance/progress").catch(() => null);
  Promise.all([statusPromise, progressPromise]).then(([status, progress]) => {
    updateTopStatus(status, { maintenance: Boolean(maintenanceFrom(status, progress)) });
    followServerStart(Boolean(status.serverStarting));
  }).catch(() => {
    // The pill keeps what it shows; a read that fails while the server starts is tried again
    followServerStart(isServerStarting);
  });
  void refreshOnboardingSidebar(statusPromise, progressPromise);
}
refreshSetupStatus();
bindTrialKeys();
onFeaturesChanged(paintFeatures);
void showServerMenu();
/** Screens the launcher opens; only these give way to the first-run guide. */
const START_VIEWS = ["", "onboarding", "dashboard"];

/** A gbrain of the user's own that was never asked about: its screen opens before anything else. */
async function shouldOpenExistingGbrain() {
  const view = await apiFetch("/api/existing-gbrain").catch(() => null);
  return view?.isPending === true;
}

void loadFeatures().then(async () => {
  if (START_VIEWS.includes(location.hash.slice(1)) && (await shouldOpenExistingGbrain())) {
    selectView("existing-gbrain");
    history.replaceState(null, "", "#existing-gbrain");
  } else if (START_VIEWS.includes(location.hash.slice(1)) && (await shouldOpenGuide())) {
    // A new install starts with the first-setup screens; the guide stays reachable from them (join a team)
    // An install already started (window closed and opened again) goes back to its progress screen instead
    const flow = await apiFetch("/api/onboarding/flow").catch(() => null);
    const view = flow && flow.status !== "idle" ? "onboarding" : "first-setup";
    selectView(view);
    history.replaceState(null, "", `#${view}`);
  } else if (START_VIEWS.includes(location.hash.slice(1)) && firstRunStep() !== null) {
    // Closed before the last setup step: saving is only turned on there, so the app opens on it until it is finished or skipped
    selectView("onboarding");
    history.replaceState(null, "", "#onboarding");
  }
  void paintBrainSwitch();
  void renderActiveView();
  void loadTrialFeatures().then(refreshBusyInstalling);
  void initUpdateBanner();
});
