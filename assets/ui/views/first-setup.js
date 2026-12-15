// First setup (direction D): welcome > what was found on this PC as one page with one yes > progress > done.
// Covers the window like the guide. Fed by /api/first-setup/*; the install steps of flow.ts join at the HOOK-UP below.

import { apiFetch, esc, navigateTo, productName } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { artSlotHtml, mountArt } from "./first-setup-art.js";
import { existingHtml, formatSize, loadPlan } from "./first-setup-existing.js";
import { loadHistoryCounts, mountHistory } from "./first-setup-history.js";
import { connectTools, isRepointable, loadTools, toolsHtml } from "./first-setup-tools.js";
import { whereHtml } from "./first-setup-where.js";

/** Where the screen state lives for this visit; null when the view is not open. */
let state = null;

const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });
const validBrains = () => state.discovery?.local.filter((brain) => brain.isValid) ?? [];

/** The rows of the plan page: brain found (or none), AI tools, past chats, where it lives. */
function rowsOf() {
  const [brain] = validBrains();
  const rows = [];
  rows.push(brain
    ? { id: "brain", art: "row-brain", fallback: "gbrain", title: t("firstSetup.brainFound", { size: formatSize(brain.sizeBytes) }), sub: state.isBrainSkipped ? t("firstSetup.startEmpty") : t("firstSetup.originalStays"), go: t("firstSetup.change") }
    : { id: "brain", art: "row-brain", fallback: "gbrain", title: t("firstSetup.noBrain"), sub: t("firstSetup.noBrainHelp") });
  if (state.tools.length) rows.push({ id: "tools", art: "row-tools", fallback: "harness", title: t("firstSetup.tools"), sub: state.tools.filter((tool) => tool.isOn).map((tool) => tool.name).join(", ") || t("firstSetup.toolsNone"), go: t("firstSetup.change") });
  const counts = state.historyCounts;
  rows.push(counts.length
    ? { id: "history", art: "row-chats", fallback: "sessionSummary", title: t("firstSetup.chatsFound"), sub: counts.map((entry) => `${entry.name} ${entry.count.toLocaleString()}`).join(" · "), go: t("firstSetup.choose") }
    : { id: "history", art: "row-chats", fallback: "sessionSummary", title: t("firstSetup.chatsNone"), sub: t("firstSetup.chatsNoneHelp") });
  rows.push({ id: "where", art: "row-location", fallback: "folders", title: t("firstSetup.where"), sub: t("firstSetup.whereHelp"), go: t("firstSetup.show") });
  // A row shows once the check has found it
  return rows.filter((row) => state.revealed.has(row.id));
}

function bodyOf(id) {
  if (id === "brain") return validBrains().length ? existingHtml({ plan: state.plan, isSkipped: state.isBrainSkipped }) : "";
  if (id === "tools") return toolsHtml({ tools: state.tools, isCopyChosen: willCopy(), plan: state.plan });
  if (id === "history") return `<div data-fs-history></div>`;
  return whereHtml({ brain: state.plan?.target ?? t("firstSetup.whereDefault"), original: state.plan && willCopy() ? state.plan.source : null });
}

function rowHtml(row) {
  const isOpen = state.open === row.id;
  const isExpandable = row.go !== undefined;
  const go = isExpandable ? `<span class="fs-row-go"><span class="fs-go-label">${esc(row.go)}</span><span class="fs-go-chevron">${icon("chevronUp")}</span></span>` : "";
  const head = `${artSlotHtml(row.art, row.fallback)}<span class="fs-row-text"><b>${esc(row.title)}</b><small>${esc(row.sub)}</small></span>${go}`;
  const headTag = isExpandable ? `<button class="fs-row-head" type="button" data-fs-open="${row.id}" aria-expanded="${isOpen}">${head}</button>` : `<div class="fs-row-head">${head}</div>`;
  // The body stays in the page and opens by animating its height, so nothing below jumps
  const body = isExpandable ? `<div class="fs-row-fold"><div class="fs-row-body"><div class="fs-row-inner">${bodyOf(row.id)}</div></div></div>` : "";
  return `<section class="fs-row ${isOpen ? "is-open" : ""} ${state.justRevealed.has(row.id) ? "is-new" : ""}" data-fs-row="${row.id}">${headTag}${body}</section>`;
}

const topHtml = () => `<header class="fs-top"><img src="/logo.svg" alt="" width="28" height="28"><b>${esc(productName())}</b></header>`;
const stageHtml = (inner) => `<div class="fs-stage">${topHtml()}<div class="fs-main">${inner}</div></div>`;

const SCREENS = {
  welcome: () => stageHtml(`<div class="fs-hero"><div><h1>${t("firstSetup.welcomeTitle")}</h1><p class="fs-lead">${t("firstSetup.welcomeBody")}</p><button class="btn btn-primary fs-big" type="button" data-fs="start">${t("firstSetup.start")}</button></div>${artSlotHtml("welcome", "gbrain", { size: "xlarge", className: "fs-art fs-art-hero" })}</div>`),
  plan: () => `${stageHtml(`<h2>${t("firstSetup.planTitle")}</h2><p class="fs-lead">${t("firstSetup.planBody")}</p>${rowsOf().map(rowHtml).join("")}${state.isScanning ? `<p class="fs-scanning">${icon("progress", { className: "icon fs-spin" })}${t("firstSetup.scanning")}</p>` : ""}`)}${state.isScanning ? "" : `<footer class="fs-bar"><span class="muted">${esc(planSummary())}</span><button class="btn btn-primary fs-big" type="button" data-fs="go" ${canGo() ? "" : "disabled"}>${t(willCopy() ? "firstSetup.copyAndContinue" : "firstSetup.continue")}</button></footer>`}`,
  progress: () => stageHtml(`<div class="fs-center">${artSlotHtml("importing", "progress", { className: "fs-art fs-art-hero" })}<h2>${t("firstSetup.copying")}</h2><p class="fs-lead">${t("firstSetup.copyingHelp", { size: formatSize(state.plan?.sizeBytes ?? 0) })}</p><div class="fs-track" role="progressbar" aria-label="${t("firstSetup.copying")}"><i></i></div></div>`),
  done: () => stageHtml(`<div class="fs-center">${artSlotHtml("done", "statusOk", { className: "fs-art fs-art-hero fs-done-mark" })}<h2>${t("firstSetup.doneTitle")}</h2><p class="fs-lead">${esc(doneSummary())}</p><div class="fs-actions"><button class="btn" type="button" data-fs="undo">${icon("undo")}${t("firstSetup.undo")}</button><button class="btn btn-primary fs-big" type="button" data-fs="finish">${t("firstSetup.continue")}</button></div></div>`),
  failed: () => stageHtml(`<div class="fs-center">${artSlotHtml("failed", "statusWarn", { className: "fs-art fs-art-hero" })}<h2>${t("firstSetup.failedTitle")}</h2><p class="fs-lead">${esc(state.error ?? "")}</p><div class="fs-actions"><button class="btn btn-primary fs-big" type="button" data-fs="retry">${t("firstSetup.retry")}</button></div></div>`),
};

const willCopy = () => validBrains().length > 0 && !state.isBrainSkipped;
const canGo = () => !willCopy() || (state.plan !== null && !state.plan.blockedBy);
const planSummary = () => (willCopy() && state.plan ? t("firstSetup.needs", { size: formatSize(state.plan.sizeBytes) }) : "");
const doneSummary = () => [state.applied ? t("firstSetup.doneCopied", { count: state.applied.ledger.fileCount }) : t("firstSetup.doneNothing"), state.failedTools.length ? t("firstSetup.toolsFailed", { tools: state.failedTools.join(", ") }) : ""].filter(Boolean).join(" ");

/** Draws the screen; `isNewScreen` lets its content move in (a repaint inside a screen stays still). */
function paint(isNewScreen = false) {
  if (!state) return;
  state.root.innerHTML = `<div class="fs ${isNewScreen ? "is-entering" : ""}">${SCREENS[state.screen]()}</div>`;
  state.justRevealed.clear();
  mountArt(state.root);
  state.isHistoryMounted = false;
  if (state.screen === "plan" && state.open === "history") mountHistoryOnce();
}

function mountHistoryOnce() {
  const host = state.root.querySelector("[data-fs-history]");
  if (!host || state.isHistoryMounted) return;
  state.isHistoryMounted = true;
  void mountHistory(host, state.signal);
}

const FOUND_GAP_MILLISECONDS = 180;
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Shows one row as soon as its check is done, never faster than one row per gap so each arrival can be seen. */
async function reveal(id, startedAt) {
  const remaining = FOUND_GAP_MILLISECONDS - (Date.now() - startedAt);
  if (remaining > 0) await wait(remaining);
  state.revealed.add(id);
  state.justRevealed.add(id);
  paint();
}

/** The check: rows appear one after the other as the PC answers (brain, AI tools, past chats, folders). */
async function scan() {
  Object.assign(state, { screen: "plan", isScanning: true, open: null });
  state.revealed.clear();
  paint(true);
  try {
    let startedAt = Date.now();
    state.discovery = await apiFetch("/api/first-setup/discover", { signal: state.signal });
    const [brain] = validBrains();
    state.plan = brain ? await loadPlan(brain.folder) : null;
    await reveal("brain", startedAt);
    startedAt = Date.now();
    state.tools = await loadTools().catch(() => []);
    if (state.tools.length) await reveal("tools", startedAt);
    startedAt = Date.now();
    state.historyCounts = await loadHistoryCounts(state.signal).catch(() => []);
    await reveal("history", startedAt);
    await reveal("where", Date.now());
    state.open = brain ? "brain" : null;
    state.isScanning = false;
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.message, retry: scan, isScanning: false });
  }
  paint();
}

async function copyBrain() {
  state.screen = "progress";
  paint(true);
  try {
    // The one yes: tools left on that ran on the old brain move to the copy
    const isRepointChosen = state.tools.some((tool) => tool.isOn && isRepointable(tool, state.plan));
    state.applied = await post("/api/first-setup/apply", { source: state.plan.source, repointTools: isRepointChosen });
    state.failedTools = await connectTools(state.tools);
    state.screen = "done";
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.message, retry: copyBrain });
  }
  paint(true);
}

async function undoCopy() {
  try {
    await post("/api/first-setup/undo", {});
    Object.assign(state, { applied: null, screen: "plan", open: "brain" });
    state.plan = await loadPlan(validBrains()[0].folder);
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.message, retry: undoCopy });
  }
  paint(true);
}

/** Opens one row and closes the other: only classes change, so the height animates. */
function toggleRow(id) {
  state.open = state.open === id ? null : id;
  for (const row of state.root.querySelectorAll("[data-fs-row]")) {
    const isOpen = row.dataset.fsRow === state.open;
    row.classList.toggle("is-open", isOpen);
    row.querySelector("[data-fs-open]")?.setAttribute("aria-expanded", String(isOpen));
  }
  if (state.open === "history") mountHistoryOnce();
}

function onClick(event) {
  const target = event.target.closest("[data-fs], [data-fs-open]");
  if (!target || !state) return;
  if (target.dataset.fsOpen) return toggleRow(target.dataset.fsOpen);
  const actions = {
    start: scan,
    copy: () => void ((state.isBrainSkipped = false), paint()),
    empty: () => void ((state.isBrainSkipped = true), paint()),
    go: () => (willCopy() ? copyBrain() : connectAndFinish()),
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

async function connectAndFinish() {
  state.failedTools = await connectTools(state.tools);
  finish();
}

/** HOOK-UP (after the keyless setup PR is merged): hand over to the install steps of flow.ts (onboarding view) once that screen reads this result. */
function finish() {
  navigateTo("onboarding");
}

function onChange(event) {
  const tool = state.tools.find((entry) => event.target.matches(`[data-fs-tool="${entry.id}"]`));
  if (!tool) return;
  tool.isOn = event.target.checked;
  paint();
  state.root.querySelector(`[data-fs-tool="${tool.id}"]`)?.focus();
}

export async function renderFirstSetup(root, ctx) {
  if (ctx.refresh && state) return;
  state = { root, signal: ctx.signal, screen: "welcome", discovery: null, plan: null, tools: [], historyCounts: [], open: null, revealed: new Set(), justRevealed: new Set(), isScanning: false, isHistoryMounted: false, isBrainSkipped: false, applied: null, failedTools: [], error: null, retry: null };
  root.onclick = onClick;
  root.onchange = onChange;
  paint(true);
}
