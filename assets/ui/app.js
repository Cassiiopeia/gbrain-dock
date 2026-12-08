// Web UI entry: the sidebar router. Each view lives in views/, shared helpers in core.js.

import { apiFetch, closeModal, esc, initTheme, initVersionBadge, loadFeatures, renderCurrentView, setViewRenderer, updateTopStatus } from "./core.js";
import { renderCapture } from "./views/capture.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderFolders } from "./views/folders.js";
import { renderHarnesses } from "./views/harness.js";
import { renderOnboarding } from "./views/onboarding.js";
import { renderSettings } from "./views/settings.js";
import { renderUpdate } from "./views/update.js";
import { t } from "./i18n.js";

const VIEW_TITLES = {
  dashboard: t("app.01"),
  onboarding: t("app.02"),
  harnesses: t("app.03"),
  folders: t("app.04"),
  capture: t("app.05"),
  update: t("app.06"),
  settings: t("app.07"),
};

let currentView = "dashboard";

async function renderActiveView() {
  const root = document.getElementById("content");
  document.getElementById("page-title").textContent = VIEW_TITLES[currentView] ?? "";
  try {
    if (currentView === "dashboard") await renderDashboard(root);
    else if (currentView === "onboarding") await renderOnboarding(root);
    else if (currentView === "harnesses") await renderHarnesses(root);
    else if (currentView === "folders") await renderFolders(root);
    else if (currentView === "capture") await renderCapture(root);
    else if (currentView === "update") await renderUpdate(root);
    else if (currentView === "settings") await renderSettings(root);
  } catch (error) {
    // Any failure while loading or rendering a view is shown in place of the view instead of a blank page.
    const title = error.code === "not_available" ? t("app.08") : t("app.09");
    root.innerHTML = `<div class="card"><div class="card-title">${title}</div><p>${esc(error.message)}</p></div>`;
  }
}

function selectView(view) {
  currentView = view;
  document.querySelectorAll(".nav-item").forEach((other) => other.classList.toggle("active", other.dataset.view === view));
}

function initNavigation() {
  document.querySelectorAll(".nav-item").forEach((navButton) => {
    navButton.addEventListener("click", () => {
      const view = navButton.dataset.view;
      selectView(view);
      history.replaceState(null, "", `#${view}`);
      renderCurrentView();
    });
  });
  const applyHash = () => {
    const hashView = location.hash.slice(1);
    if (Object.hasOwn(VIEW_TITLES, hashView) && hashView !== currentView) {
      selectView(hashView);
      renderCurrentView();
    }
  };
  window.addEventListener("hashchange", applyHash);
  // The launcher opens #onboarding on first run; any view name works as the hash.
  const hashView = location.hash.slice(1);
  if (Object.hasOwn(VIEW_TITLES, hashView)) selectView(hashView);

  document.getElementById("quick-refresh").addEventListener("click", () => renderCurrentView());
  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("modal-backdrop").addEventListener("click", (event) => {
    if (event.target.id === "modal-backdrop") closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });
}

setViewRenderer(renderActiveView);
initTheme();
initVersionBadge();
initNavigation();
Promise.all([
  loadFeatures(),
  apiFetch("/api/status").then(updateTopStatus).catch(() => {
    // Status pill stays in checking state until dashboard or refresh succeeds.
  }),
]).then(() => renderCurrentView());
