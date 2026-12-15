// First setup (direction D): welcome > what was found on this PC as one page with one yes > progress > done.
// Covers the window like the guide. Fed by /api/first-setup/*; the install steps of flow.ts join at the HOOK-UP below.

import { apiFetch, esc, navigateTo, productName } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { artSlotHtml, mountArt } from "./first-setup-art.js";
import { existingHtml, formatSize, loadPlan } from "./first-setup-existing.js";
import { historyHtml, loadHistory, mountDetails, startHistory } from "./first-setup-history.js";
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
  const counts = state.history;
  rows.push(counts.length
    ? { id: "history", art: "row-chats", fallback: "sessionSummary", title: t("firstSetup.chatsFound"), sub: counts.map((entry) => `${entry.name} ${entry.count.toLocaleString()}`).join(" · "), go: t("firstSetup.change") }
    : { id: "history", art: "row-chats", fallback: "sessionSummary", title: t("firstSetup.chatsNone"), sub: t("firstSetup.chatsNoneHelp") });
  rows.push({ id: "where", art: "row-location", fallback: "folders", title: t("firstSetup.where"), sub: t("firstSetup.whereHelp"), go: t("firstSetup.show") });
  // A row shows once the check has found it
  return rows.filter((row) => state.revealed.has(row.id));
}

function bodyOf(id) {
  if (id === "brain") return validBrains().length ? existingHtml({ plan: state.plan, isSkipped: state.isBrainSkipped }) : "";
  if (id === "tools") return toolsHtml({ tools: state.tools, isCopyChosen: willCopy(), plan: state.plan });
  if (id === "history") return historyHtml(state.history);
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
  progress: () => stageHtml(`<div class="fs-center">${artSlotHtml("importing", "progress", { className: "fs-art fs-art-hero" })}<h2 data-fs-phase>${t("firstSetup.phaseCopy")}</h2><p class="fs-lead" data-fs-bytes>${formatSize(0)} / ${formatSize(state.plan?.sizeBytes ?? 0)}</p><div class="fs-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><div class="fs-actions"><button class="btn" type="button" data-fs="stop">${t("firstSetup.stop")}</button></div></div>`),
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
    state.history = await loadHistory(state.signal).catch(() => []);
    await reveal("history", startedAt);
    await reveal("where", Date.now());
    state.open = brain ? "brain" : null;
    state.isScanning = false;
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.message, retry: scan, isScanning: false });
  }
  paint();
}

const COPY_POLL_MILLISECONDS = 250;
const PHASE_TEXT = { copy: "firstSetup.phaseCopy", check: "firstSetup.phaseCheck", switch: "firstSetup.phaseSwitch" };

/** Shows the real copy progress; the bar only moves forward. */
function showCopy(progress, ratio) {
  const bar = state.root.querySelector(".fs-track > i");
  if (!bar) return;
  bar.style.transform = `scaleX(${ratio})`;
  state.root.querySelector(".fs-track").setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
  state.root.querySelector("[data-fs-phase]").textContent = t(PHASE_TEXT[progress.phase] ?? "firstSetup.phaseCopy");
  // Stop only while files are still being copied or checked (the switch step is not stoppable)
  state.root.querySelector('[data-fs="stop"]').hidden = progress.phase === "switch";
  state.root.querySelector("[data-fs-bytes]").textContent = `${formatSize(progress.copiedBytes)} / ${formatSize(progress.totalBytes)}`;
}

/** Follows the copy job until it ends: its result, or an error (stopped, failed). */
async function followCopy() {
  let ratio = 0;
  for (;;) {
    const progress = await apiFetch("/api/first-setup/progress", { signal: state.signal });
    if (progress.phase === "done") return progress.result;
    if (progress.phase === "failed" || progress.phase === "stopped") throw Object.assign(new Error(progress.error?.message ?? ""), { code: progress.error?.code });
    const phaseRatio = progress.phase === "copy" && progress.totalBytes ? progress.copiedBytes / progress.totalBytes : 1;
    ratio = Math.max(ratio, Math.min(phaseRatio, 1));
    showCopy(progress, ratio);
    await wait(COPY_POLL_MILLISECONDS);
  }
}

async function copyBrain() {
  state.screen = "progress";
  paint(true);
  try {
    // The one yes: tools left on that ran on the old brain move to the copy
    const isRepointChosen = state.tools.some((tool) => tool.isOn && isRepointable(tool, state.plan));
    await post("/api/first-setup/apply", { source: state.plan.source, repointTools: isRepointChosen });
    state.applied = await followCopy();
    state.failedTools = await connectTools(state.tools);
    await startHistory(state.history).catch(() => {});
    state.screen = "done";
  } catch (error) {
    // A stopped copy leaves nothing behind: back to the plan
    if (error.code === "copy_stopped") Object.assign(state, { screen: "plan", open: "brain" });
    else Object.assign(state, { screen: "failed", error: error.message, retry: copyBrain });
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

const KEEP_IN_PLACE_MILLISECONDS = 320;

/** While rows fold, the clicked row keeps its place on the screen (the page scrolls by what the rows above give or take). */
function keepInPlace(row) {
  if (!row) return;
  const top = row.getBoundingClientRect().top;
  const endsAt = performance.now() + KEEP_IN_PLACE_MILLISECONDS;
  const step = () => {
    const shift = row.getBoundingClientRect().top - top;
    if (shift) window.scrollBy(0, shift);
    if (performance.now() < endsAt) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Opens one row and closes the other: only classes change, so the height animates. */
function toggleRow(id) {
  state.open = state.open === id ? null : id;
  for (const row of state.root.querySelectorAll("[data-fs-row]")) {
    const isOpen = row.dataset.fsRow === state.open;
    row.classList.toggle("is-open", isOpen);
    row.querySelector("[data-fs-open]")?.setAttribute("aria-expanded", String(isOpen));
  }
  keepInPlace(state.root.querySelector(`[data-fs-row="${id}"]`));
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
    "history-details": () => void mountDetails(state.root.querySelector("[data-fs-history]"), state.signal),
    stop: () => post("/api/first-setup/stop", {}),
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
  await startHistory(state.history).catch(() => {});
  finish();
}

/** HOOK-UP (after the keyless setup PR is merged): hand over to the install steps of flow.ts (onboarding view) once that screen reads this result. */
function finish() {
  navigateTo("onboarding");
}

function onChange(event) {
  const chatTool = state.history.find((entry) => event.target.matches(`[data-fs-history-tool="${entry.id}"]`));
  if (chatTool) {
    chatTool.isOn = event.target.checked;
    return;
  }
  const tool = state.tools.find((entry) => event.target.matches(`[data-fs-tool="${entry.id}"]`));
  if (!tool) return;
  tool.isOn = event.target.checked;
  paint();
  state.root.querySelector(`[data-fs-tool="${tool.id}"]`)?.focus();
}

export async function renderFirstSetup(root, ctx) {
  if (ctx.refresh && state) return;
  state = { root, signal: ctx.signal, screen: "welcome", discovery: null, plan: null, tools: [], history: [], open: null, revealed: new Set(), justRevealed: new Set(), isScanning: false, isBrainSkipped: false, applied: null, failedTools: [], error: null, retry: null };
  root.onclick = onClick;
  root.onchange = onChange;
  paint(true);
}
