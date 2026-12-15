// First setup (direction D): welcome > what was found on this PC as one page with one yes > progress > done.
// Covers the window like the guide. Fed by /api/first-setup/*; the install steps of flow.ts join at the HOOK-UP below.

import { apiFetch, esc, navigateTo, productName } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { artSlotHtml, mountArt } from "./first-setup-art.js";
import { existingHtml, formatSize, loadPlan } from "./first-setup-existing.js";
import { mountHistory } from "./first-setup-history.js";
import { whereHtml } from "./first-setup-where.js";

/** Where the screen state lives for this visit; null when the view is not open. */
let state = null;

const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });
const validBrains = () => state.discovery.local.filter((brain) => brain.isValid);

/** The rows of the plan page: brain found (or none), past chats, where it lives. */
function rowsOf() {
  const [brain] = validBrains();
  const rows = [];
  rows.push(brain
    ? { id: "brain", art: "row-brain", fallback: "gbrain", title: t("firstSetup.brainFound", { size: formatSize(brain.sizeBytes) }), sub: state.isBrainSkipped ? t("firstSetup.startEmpty") : t("firstSetup.originalStays"), go: t("firstSetup.change") }
    : { id: "brain", art: "row-brain", fallback: "gbrain", title: t("firstSetup.noBrain"), sub: t("firstSetup.noBrainHelp") });
  rows.push({ id: "history", art: "row-chats", fallback: "sessionSummary", title: t("firstSetup.chats"), sub: t("firstSetup.chatsHelp"), go: t("firstSetup.choose") });
  rows.push({ id: "where", art: "row-location", fallback: "folders", title: t("firstSetup.where"), sub: t("firstSetup.whereHelp"), go: t("firstSetup.show") });
  return rows;
}

function bodyOf(id) {
  if (id === "brain") return validBrains().length ? existingHtml({ brain: validBrains()[0], plan: state.plan, isRepointChosen: state.isRepointChosen, isSkipped: state.isBrainSkipped }) : "";
  if (id === "history") return `<div data-fs-history></div>`;
  return whereHtml({ brain: state.plan?.target ?? t("firstSetup.whereDefault"), original: state.plan && !state.isBrainSkipped ? state.plan.source : null });
}

function rowHtml(row) {
  const isOpen = state.open === row.id;
  const isExpandable = row.go !== undefined;
  const head = `${artSlotHtml(row.art, row.fallback)}<span class="fs-row-text"><b>${esc(row.title)}</b><small>${esc(row.sub)}</small></span>${isExpandable ? `<span class="fs-row-go">${isOpen ? icon("chevronUp") : esc(row.go)}</span>` : ""}`;
  const headTag = isExpandable ? `<button class="fs-row-head" type="button" data-fs-open="${row.id}" aria-expanded="${isOpen}">${head}</button>` : `<div class="fs-row-head">${head}</div>`;
  return `<section class="fs-row ${isOpen ? "is-open" : ""}">${headTag}${isOpen ? `<div class="fs-row-body">${bodyOf(row.id)}</div>` : ""}</section>`;
}

const topHtml = () => `<header class="fs-top"><img src="/logo.svg" alt="" width="28" height="28"><b>${esc(productName())}</b></header>`;
const stageHtml = (inner) => `<div class="fs-stage">${topHtml()}<div class="fs-main">${inner}</div></div>`;

const SCREENS = {
  welcome: () => stageHtml(`<div class="fs-hero"><div><h1>${t("firstSetup.welcomeTitle")}</h1><p class="fs-lead">${t("firstSetup.welcomeBody")}</p><button class="btn btn-primary fs-big" type="button" data-fs="start">${t("firstSetup.start")}</button></div>${artSlotHtml("welcome", "gbrain", { size: "xlarge", className: "fs-art fs-art-hero" })}</div>`),
  scanning: () => stageHtml(`<div class="fs-center">${artSlotHtml("scanning", "search", { className: "fs-art fs-art-hero" })}<p class="fs-lead">${t("firstSetup.scanning")}</p></div>`),
  plan: () => `${stageHtml(`<h2>${t("firstSetup.planTitle")}</h2><p class="fs-lead">${t("firstSetup.planBody")}</p>${rowsOf().map(rowHtml).join("")}`)}<footer class="fs-bar"><span class="muted">${esc(planSummary())}</span><button class="btn btn-primary fs-big" type="button" data-fs="go" ${canGo() ? "" : "disabled"}>${t(willCopy() ? "firstSetup.copyAndContinue" : "firstSetup.continue")}</button></footer>`,
  progress: () => stageHtml(`<div class="fs-center">${artSlotHtml("importing", "progress", { className: "fs-art fs-art-hero" })}<h2>${t("firstSetup.copying")}</h2><p class="fs-lead">${t("firstSetup.copyingHelp")}</p></div>`),
  done: () => stageHtml(`<div class="fs-center">${artSlotHtml("done", "statusOk", { className: "fs-art fs-art-hero" })}<h2>${t("firstSetup.doneTitle")}</h2><p class="fs-lead">${esc(doneSummary())}</p><div class="fs-actions"><button class="btn" type="button" data-fs="undo">${icon("undo")}${t("firstSetup.undo")}</button><button class="btn btn-primary fs-big" type="button" data-fs="finish">${t("firstSetup.continue")}</button></div></div>`),
  failed: () => stageHtml(`<div class="fs-center">${artSlotHtml("failed", "statusWarn", { className: "fs-art fs-art-hero" })}<h2>${t("firstSetup.failedTitle")}</h2><p class="fs-lead">${esc(state.error ?? "")}</p><div class="fs-actions"><button class="btn btn-primary fs-big" type="button" data-fs="retry">${t("firstSetup.retry")}</button></div></div>`),
};

const willCopy = () => validBrains().length > 0 && !state.isBrainSkipped;
const canGo = () => !willCopy() || (state.plan !== null && !state.plan.blockedBy);
const planSummary = () => (willCopy() && state.plan ? t("firstSetup.needs", { size: formatSize(state.plan.sizeBytes) }) : "");
const doneSummary = () => (state.applied ? t("firstSetup.doneCopied", { count: state.applied.ledger.fileCount }) : t("firstSetup.doneNothing"));

function paint() {
  if (!state) return;
  state.root.innerHTML = `<div class="fs">${SCREENS[state.screen]()}</div>`;
  mountArt(state.root);
  if (state.screen === "plan" && state.open === "history") void mountHistory(state.root.querySelector("[data-fs-history]"), state.signal);
}

async function scan() {
  state.screen = "scanning";
  paint();
  try {
    state.discovery = await apiFetch("/api/first-setup/discover", { signal: state.signal });
    const [brain] = validBrains();
    state.plan = brain ? await loadPlan(brain.folder) : null;
    state.screen = "plan";
    state.open = brain ? "brain" : null;
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.message, retry: scan });
  }
  paint();
}

async function copyBrain() {
  state.screen = "progress";
  paint();
  try {
    state.applied = await post("/api/first-setup/apply", { source: state.plan.source, repointTools: state.isRepointChosen });
    state.screen = "done";
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.message, retry: copyBrain });
  }
  paint();
}

async function undoCopy() {
  try {
    await post("/api/first-setup/undo", {});
    Object.assign(state, { applied: null, screen: "plan", open: "brain" });
    state.plan = await loadPlan(validBrains()[0].folder);
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.message, retry: undoCopy });
  }
  paint();
}

function onClick(event) {
  const target = event.target.closest("[data-fs], [data-fs-open]");
  if (!target || !state) return;
  if (target.dataset.fsOpen) {
    state.open = state.open === target.dataset.fsOpen ? null : target.dataset.fsOpen;
    return paint();
  }
  const actions = {
    start: scan,
    copy: () => void ((state.isBrainSkipped = false), paint()),
    empty: () => void ((state.isBrainSkipped = true), paint()),
    go: () => (willCopy() ? copyBrain() : finish()),
    undo: undoCopy,
    retry: () => state.retry?.(),
    recheck: async () => {
      state.plan = await loadPlan(validBrains()[0].folder);
      paint();
    },
    finish,
  };
  void actions[target.dataset.fs]?.();
}

/** HOOK-UP (after the keyless setup PR is merged): hand over to the install steps of flow.ts (onboarding view) once that screen reads this result. */
function finish() {
  navigateTo("onboarding");
}

function onChange(event) {
  if (event.target.matches("[data-fs=repoint]")) state.isRepointChosen = event.target.checked;
}

export async function renderFirstSetup(root, ctx) {
  if (ctx.refresh && state) return;
  state = { root, signal: ctx.signal, screen: "welcome", discovery: null, plan: null, open: null, isRepointChosen: true, isBrainSkipped: false, applied: null, error: null, retry: null };
  root.onclick = onClick;
  root.onchange = onChange;
  paint();
}
