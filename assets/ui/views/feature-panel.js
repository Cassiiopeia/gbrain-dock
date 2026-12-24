// What "Try it" opens, in the card's own place: a small panel to try the feature without leaving the screen.
// Saving is a preview until "Keep" (nothing is stored); a backup runs here with its progress; moving to
// PostgreSQL needs a long setup, so the panel leads to its screen.
import { apiFetch, esc, navigateTo, renderCurrentView, showToast, withBusy } from "../core.js";
import { previewedFeatureId, startPreview, stopPreview } from "../features.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { HIGHLIGHT_TARGETS } from "./feature-art.js";
import { BACKUP_STARTED } from "./settings-backup.js";
import { toggleHtml } from "./set-rows.js";

const POLL_MS = 1000;
const FIND_EVERY_MS = 200;
const FIND_TRIES = 50;
const FLASH_MS = 3600;

let openId = null;
let isCopying = false;
let repaint = () => {};

export const openPanelId = () => openId;

export function openPanel(id, onChange) {
  openId = id;
  repaint = onChange;
  repaint();
}

/** Closing means "Go back": a preview is dropped. A running backup carries on, and the person is told so. */
export function closePanel() {
  const wasPreviewing = previewedFeatureId() === openId;
  openId = null;
  if (isCopying) showToast(t("features.panel.backupContinues"));
  isCopying = false;
  if (wasPreviewing) {
    stopPreview();
    void renderCurrentView();
  }
  repaint();
}

/** Takes the person to the control on its own screen and points at it, without pressing it. */
function goToScreen(id) {
  const { view, selector } = HIGHLIGHT_TARGETS[id];
  closePanel();
  navigateTo(view);
  let tries = 0;
  let previous = null;
  const timer = setInterval(() => {
    const target = document.querySelector(selector);
    // Screens redraw while they load: point only once the same element stayed for one round
    if (target && target === previous) {
      clearInterval(timer);
      const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ block: "center", behavior: isStill ? "auto" : "smooth" });
      target.classList.add("feature-flash");
      (target.matches("button") ? target : target.querySelector("button"))?.focus({ preventScroll: true });
      setTimeout(() => target.classList.remove("feature-flash"), FLASH_MS);
    }
    previous = target;
    if (++tries >= FIND_TRIES) clearInterval(timer);
  }, FIND_EVERY_MS);
}

const button = (action, text, isPrimary = false) => `<button type="button" class="btn btn-sm ${isPrimary ? "btn-primary" : "btn-ghost"}" data-panel="${action}">${esc(text)}</button>`;

function frameHtml(id, content, actions) {
  return `<button type="button" class="trial-close" data-panel="close" aria-label="${esc(t("features.close"))}">${icon("close", { size: 14 })}</button>
    <div class="trial-card-body">
      <div class="trial-eyebrow">${t("features.eyebrow")}</div>
      <h2 id="trial-card-title">${t(`features.highlight.${id}.title`)}</h2>
      ${content}
      <div class="trial-actions">${actions}</div>
    </div>`;
}

/** Draws into the card's element and wires its buttons. `actions`: name > handler. */
function fill(card, id, content, buttons, actions) {
  card.innerHTML = frameHtml(id, content, buttons);
  for (const [name, handler] of Object.entries({ close: closePanel, ...actions })) {
    for (const target of card.querySelectorAll(`[data-panel="${name}"]`)) target.addEventListener("click", () => handler(target));
  }
}

async function keepSaving(target) {
  if (previewedFeatureId() !== "conversationSaving") return closePanel();
  await withBusy(target, async () => {
    try {
      await apiFetch("/api/capture", { method: "POST", body: JSON.stringify({ sessions: true, autoSave: true }) });
      closePanel();
      showToast(t("features.panel.savingKept"));
    } catch (error) {
      // The panel and the preview stay so that "Keep" can be pressed again
      showToast(t("features.keepFailed", { error: error.message }), "err");
    }
  });
}

async function savingPanel(card) {
  // Without the list the switch still works; the tools are named only when known
  const tools = (await apiFetch("/api/capture?worklogs=0").catch(() => null))?.autoSave?.tools ?? [];
  if (openId !== "conversationSaving" || !card.isConnected) return;
  const label = t("features.panel.savingSwitch");
  fill(card, "conversationSaving", `
    <div class="trial-switch-row"><span>${esc(label)}</span>${toggleHtml("trial-saving", previewedFeatureId() === "conversationSaving", label)}</div>
    <ul class="trial-tools">${tools.map((tool) => `<li>${esc(tool)}</li>`).join("")}</ul>
    <p>${t("features.panel.savingHint")}</p>`,
  button("back", t("features.goBack")) + button("keep", t("features.keep"), true),
  { back: closePanel, keep: keepSaving });
  const input = card.querySelector("#trial-saving");
  input.addEventListener("change", () => {
    if (input.checked) startPreview("conversationSaving");
    else stopPreview();
    void renderCurrentView();
  });
  input.focus();
}

function backupRunningHtml() {
  return `<p role="status">${t("backup.copying")}</p><div class="trial-running" aria-hidden="true"><b></b></div>`;
}

function backupFailure(run) {
  return run.refusal ? t(`backup.reason.${run.refusal.reason}`, run.refusal.values) : run.error;
}

async function followBackup(card) {
  let run;
  try {
    run = (await apiFetch("/api/backup")).run;
  } catch (error) {
    run = { phase: "failed", error: error.message };
  }
  if (openId !== "backup" || !card.isConnected) return;
  if (run.phase === "backingUp") {
    setTimeout(() => void followBackup(card), POLL_MS);
    return;
  }
  isCopying = false;
  const isMade = run.phase === "done";
  fill(card, "backup", `<p role="status">${isMade ? t("backup.made") : esc(backupFailure(run))}</p>`,
    button("screen", t("features.panel.openSettings")) + button("close", t("features.close"), true),
    { screen: () => goToScreen("backup") });
}

async function makeBackup(card) {
  fill(card, "backup", backupRunningHtml(), button("close", t("features.close")), {});
  isCopying = true;
  try {
    await apiFetch("/api/backup/create", { method: "POST", body: "{}" });
  } catch (error) {
    showToast(error.message, "err");
    isCopying = false;
    return backupPanel(card);
  }
  document.dispatchEvent(new CustomEvent(BACKUP_STARTED));
  await followBackup(card);
}

function backupPanel(card) {
  fill(card, "backup", `<p>${t("backup.private")}</p>`,
    button("close", t("features.close")) + button("run", t("backup.now"), true),
    { run: () => void makeBackup(card) });
  card.querySelector('[data-panel="run"]').focus();
}

function databasePanel(card) {
  fill(card, "postgresql", `<p>${t("features.panel.databaseLine")}</p>`,
    button("close", t("features.close")) + button("screen", t("features.panel.openDatabase"), true),
    { screen: () => goToScreen("postgresql") });
  card.querySelector('[data-panel="screen"]').focus();
}

const PANELS = { conversationSaving: savingPanel, backup: backupPanel, postgresql: databasePanel };

/** The card element stays; only what is inside changes. */
export function drawPanel(holder) {
  let card = holder.querySelector(".trial-card");
  if (card?.dataset.panel === openId) return;
  if (!card) {
    holder.innerHTML = `<aside class="trial-card" aria-labelledby="trial-card-title"></aside>`;
    card = holder.firstElementChild;
    // Opened from further down the page, the band above it has to come into view
    requestAnimationFrame(() => card.scrollIntoView({ block: "nearest" }));
  }
  card.dataset.panel = openId;
  delete card.dataset.card;
  card.setAttribute("role", "dialog");
  card.innerHTML = "";
  void PANELS[openId](card);
}
