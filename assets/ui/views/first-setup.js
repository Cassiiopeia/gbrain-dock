// First setup (direction D): welcome > what was found on this PC as one page with one yes > progress > done.
// Covers the window like the guide. Fed by /api/first-setup/*; the install steps (onboarding view) follow in finish().

import { storageBodyHtml, storageScreenHtml, storageSummary } from "./first-setup-storage.js";
import { apiFetch, esc, navigateTo, productName, showToast } from "../core.js";
import { knownFeatures, loadTrialFeatures, saveFeature } from "../features.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";
import { artSlotHtml, mountArt } from "./first-setup-art.js";
import { existingHtml, formatSize, loadPlan } from "./first-setup-existing.js";
import { historyHtml, loadHistory, mountDetails, startHistory } from "./first-setup-history.js";
import { loadSessionStorageState } from "./session-storage-state.js";
import { applyEmbeddingEvent, checkedSelection, embeddingChoiceHtml, loadEmbeddingChoice, saveEmbeddingChoice, selectionSummary, startingSelection } from "./embedding-choice.js";
import { bunPathNoteHtml, connectTools, isRepointable, loadTools, toolsHtml } from "./first-setup-tools.js";
import { whereHtml } from "./first-setup-where.js";

/** A plain sentence for the cause, what stayed untouched, and the raw text only behind "Details". */
function failureHtml() {
  const key = `firstSetup.failure.${state.failureCode}`;
  const sentence = t(state.failureCode && t(key) !== key ? key : "firstSetup.failure.unknown");
  const nothingChanged = state.failureCode?.startsWith("copy_") ? `<p class="fs-lead">${t("firstSetup.nothingChanged")}</p>` : "";
  const details = state.error ? `<button class="fs-more" type="button" data-fs="failure-details">${t("firstSetup.details")}</button><pre class="fs-raw" hidden>${esc(state.error)}</pre>` : "";
  return `<p class="fs-lead">${esc(sentence)}</p>${nothingChanged}${details}`;
}

/** Where the screen state lives for this visit; null when the view is not open. */
let state = null;

const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });
const validBrains = () => state.discovery?.local.filter((brain) => brain.isValid) ?? [];

/** What is said about new chats follows the real session storage setting (unreadable: nothing is promised). */
function chatsNoneHelp() {
  if (state.sessionStorage.isSessionStorageOn === true) return t("firstSetup.chatsNoneHelp");
  return state.sessionStorage.isSessionStorageOn === false ? t("firstSetup.chatsNoneHelpOff") : "";
}

/** The rows of the plan page: brain found (or none), AI tools, past chats, search model, where it lives. */
function rowsOf() {
  const [brain] = validBrains();
  const rows = [];
  rows.push(brain
    ? { id: "brain", art: "row-brain", fallback: "gbrain", title: t("firstSetup.brainFound", { size: formatSize(brain.sizeBytes) }), sub: state.isBrainSkipped ? t("firstSetup.startEmpty") : t("firstSetup.originalStays"), go: t("firstSetup.change") }
    // A brain found on the person's server is the one that will be used: nothing new is made
    : state.storage === "existing" && state.serverAnswer && state.serverAnswer.existingPages !== null
      ? { id: "brain", art: "row-brain", fallback: "gbrain", title: t("firstSetup.serverBrain"), sub: t("firstSetup.serverBrainHelp", { count: state.serverAnswer.existingPages }) }
      : { id: "brain", art: "row-brain", fallback: "gbrain", title: t("firstSetup.noBrain"), sub: t("firstSetup.noBrainHelp") });
  if (state.tools.length) rows.push({ id: "tools", art: "row-tools", fallback: "harness", title: t("firstSetup.tools"), sub: state.tools.filter((tool) => tool.isOn).map((tool) => tool.name).join(", ") || t("firstSetup.toolsNone"), go: t("firstSetup.change") });
  const counts = state.history;
  rows.push(counts.length
    ? { id: "history", art: "row-chats", fallback: "sessionSummary", title: t("firstSetup.chatsFound"), sub: counts.map((entry) => t("firstSetup.chatCount", { name: entry.name, count: entry.count.toLocaleString() })).join(" · "), go: t("firstSetup.change") }
    : { id: "history", art: "row-chats", fallback: "sessionSummary", title: t("firstSetup.chatsNone"), sub: chatsNoneHelp() });
  // A brain brought over keeps its own search model; only a new brain asks which one to make
  if (state.embedding && !willCopy()) rows.push({ id: "embedding", art: "row-search", fallback: "embedding", title: t("firstSetup.searchTitle"), sub: selectionSummary(state.embedding.view, state.embedding.selection), go: t("firstSetup.change") });
  // Only a new brain can be made elsewhere; folded away, the built-in database is already chosen
  if (state.privateServer && !willCopy()) rows.push({ id: "storage", art: "row-storage", fallback: "folders", title: t("firstSetup.storageTitle"), sub: storageSummary(state.storage), go: t("firstSetup.change") });
  rows.push({ id: "where", art: "row-location", fallback: "folders", title: t("firstSetup.where"), sub: t(state.storage === "existing" ? "firstSetup.whereServer" : "firstSetup.whereHelp"), go: t("firstSetup.show") });
  // A row shows once the check has found it
  return rows.filter((row) => state.revealed.has(row.id));
}

function bodyOf(id) {
  if (id === "storage") return storageBodyHtml(state.storage, state.privateServer, state.serverForm, state.serverAnswer);
  if (id === "brain") return validBrains().length ? existingHtml({ plan: state.plan, isSkipped: state.isBrainSkipped }) : "";
  if (id === "tools") return toolsHtml({ tools: state.tools, isCopyChosen: willCopy(), plan: state.plan, shellPath: state.shellPath });
  if (id === "history") return historyHtml(state.history, state.sessionStorage);
  if (id === "embedding") return `${embeddingChoiceHtml(state.embedding.view, state.embedding.selection)}${state.embedding.error ? `<p class="guide-error" role="alert">${esc(state.embedding.error)}</p>` : ""}`;
  return whereHtml({ brain: state.plan?.target ?? t("firstSetup.whereDefault"), original: state.plan && willCopy() ? state.plan.source : null });
}

function rowHtml(row) {
  const isOpen = state.openRows.has(row.id);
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
  database: () => storageScreenHtml(state.databaseRun, stageHtml),
  welcome: () => stageHtml(`<div class="fs-hero"><div><h1>${t("firstSetup.welcomeTitle")}</h1><p class="fs-lead">${t("firstSetup.welcomeBody")}</p><button class="btn btn-primary fs-big" type="button" data-fs="start">${t("firstSetup.start")}</button> <button class="btn btn-ghost" type="button" data-fs="join-team">${t("firstSetup.joinTeam")}</button></div>${artSlotHtml("welcome", "gbrain", { size: "xlarge", className: "fs-art fs-art-hero" })}</div>`),
  plan: () => `${stageHtml(`<h2>${t("firstSetup.planTitle")}</h2><p class="fs-lead">${t("firstSetup.planBody")}</p>${rowsOf().map(rowHtml).join("")}${state.isScanning ? `<p class="fs-scanning">${icon("progress", { className: "icon fs-spin" })}${t("firstSetup.scanning")}</p>` : ""}`)}${state.isScanning ? "" : `<footer class="fs-bar"><span class="muted">${esc(planSummary())}</span><button class="btn btn-primary fs-big" type="button" data-fs="go" ${canGo() ? "" : "disabled"}>${t(willCopy() ? "firstSetup.copyAndContinue" : "firstSetup.continue")}</button></footer>`}`,
  progress: () => stageHtml(`<div class="fs-center">${artSlotHtml("importing", "progress", { className: "fs-art fs-art-hero" })}<h2 data-fs-phase>${t("firstSetup.phaseCopy")}</h2><p class="fs-lead" data-fs-bytes>${formatSize(0)} / ${formatSize(state.plan?.sizeBytes ?? 0)}</p><div class="fs-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><div class="fs-actions"><button class="btn" type="button" data-fs="stop">${t("firstSetup.stop")}</button></div></div>`),
  done: () => stageHtml(`<div class="fs-center">${artSlotHtml("done", "statusOk", { className: "fs-art fs-art-hero fs-done-mark" })}<h2>${t("firstSetup.doneTitle")}</h2><p class="fs-lead">${esc(doneSummary())}</p>${bunPathNoteHtml(state.tools, state.shellPath)}<div class="fs-actions"><button class="btn" type="button" data-fs="undo">${icon("undo")}${t("firstSetup.undo")}</button><button class="btn btn-primary fs-big" type="button" data-fs="finish">${t("firstSetup.continue")}</button></div></div>`),
  failed: () => stageHtml(`<div class="fs-center">${artSlotHtml("failed", "statusWarn", { className: "fs-art fs-art-hero" })}<h2>${t("firstSetup.failedTitle")}</h2>${failureHtml()}<div class="fs-actions"><button class="btn btn-primary fs-big" type="button" data-fs="retry">${t("firstSetup.retry")}</button></div></div>`),
};

const willCopy = () => validBrains().length > 0 && !state.isBrainSkipped;
const canGo = () => (!willCopy() ? state.storage !== "existing" || state.serverAnswer?.isReady === true : state.plan !== null && !state.plan.blockedBy);
const planSummary = () => [willCopy() && state.plan ? t("firstSetup.needs", { size: formatSize(state.plan.sizeBytes) }) : "", t("firstSetup.continueNote")].filter(Boolean).join(" ");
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

/** The check: rows appear one after the other as the PC answers (brain, AI tools, past chats, search model, folders). */
async function scan() {
  Object.assign(state, { screen: "plan", isScanning: true, openRows: new Set() });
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
    state.shellPath = await apiFetch("/api/shell-path", { signal: state.signal }).catch(() => null);
    if (state.tools.length) await reveal("tools", startedAt);
    startedAt = Date.now();
    state.history = await loadHistory(state.signal).catch(() => []);
    state.sessionStorage = await loadSessionStorageState(state.signal);
    await reveal("history", startedAt);
    startedAt = Date.now();
    // Without an answer the install goes on with the usual choice
    state.embedding = await loadEmbeddingChoice(state.signal).then((view) => ({ view, selection: startingSelection(view), error: null })).catch(() => null);
    if (state.embedding) await reveal("embedding", startedAt);
    // Asked here, not on opening: the row appears with the others the check found
    state.privateServer = await apiFetch("/api/database/private", { signal: state.signal }).catch(() => null);
    if (state.privateServer) await reveal("storage", Date.now());
    await reveal("where", Date.now());
    state.openRows = new Set(brain ? ["brain"] : ["embedding"]);
    state.isScanning = false;
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.original ?? error.message, failureCode: error.code, retry: scan, isScanning: false });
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
    const toolsToRepoint = state.tools.filter((tool) => tool.isOn && isRepointable(tool, state.plan)).map((tool) => tool.id);
    await post("/api/first-setup/apply", { source: state.plan.source, repointTools: toolsToRepoint });
    state.applied = await followCopy();
    // The tools are connected next: the screen says so instead of staying on "copying"
    showCopy({ phase: "switch", copiedBytes: state.applied.ledger.sizeBytes, totalBytes: state.applied.ledger.sizeBytes }, 1);
    state.failedTools = await connectTools(state.tools);
    await startHistory(state.history).catch(() => {});
    state.screen = "done";
  } catch (error) {
    // A stopped copy leaves nothing behind: back to the plan
    if (error.code === "copy_stopped") Object.assign(state, { screen: "plan", openRows: new Set(["brain"]) });
    else Object.assign(state, { screen: "failed", error: error.original ?? error.message, failureCode: error.code, retry: copyBrain });
  }
  paint(true);
}

async function undoCopy() {
  try {
    await post("/api/first-setup/undo", {});
    Object.assign(state, { applied: null, screen: "plan", openRows: new Set(["brain"]) });
    state.plan = await loadPlan(validBrains()[0].folder);
  } catch (error) {
    Object.assign(state, { screen: "failed", error: error.original ?? error.message, failureCode: error.code, retry: undoCopy });
  }
  paint(true);
}

/** Opens or closes the clicked row only: open rows stay open until closed, so nothing above ever folds under the user's finger. */
function toggleRow(id) {
  const isOpen = !state.openRows.has(id);
  if (isOpen) state.openRows.add(id);
  else state.openRows.delete(id);
  const row = state.root.querySelector(`[data-fs-row="${id}"]`);
  row.classList.toggle("is-open", isOpen);
  row.querySelector("[data-fs-open]")?.setAttribute("aria-expanded", String(isOpen));
}

function onClick(event) {
  const target = event.target.closest("[data-fs], [data-fs-open]");
  if (!target || !state) return;
  if (target.dataset.fsOpen) return toggleRow(target.dataset.fsOpen);
  if (target.dataset.fs === "storage-builtin") return void useBuiltinStorage();
  if (target.dataset.fs === "storage-retry") return void setUpStorage();
  if (target.dataset.fs === "db-check") return void checkServer(false);
  if (target.dataset.fs === "db-use") return void checkServer(true);
  const actions = {
    start: scan,
    "join-team": () => navigateTo("guide"),
    copy: () => void ((state.isBrainSkipped = false), paint()),
    empty: () => void ((state.isBrainSkipped = true), paint()),
    go: async () => ((await saveSearchChoice()) ? (willCopy() ? copyBrain() : connectAndFinish()) : undefined),
    undo: undoCopy,
    "history-details": () => void mountDetails(state.root.querySelector("[data-fs-history]"), state.signal),
    stop: () => post("/api/first-setup/stop", {}),
    "failure-details": () => state.root.querySelector(".fs-raw").toggleAttribute("hidden"),
    retry: () => state.retry?.(),
    recheck: async () => {
      state.plan = await loadPlan(validBrains()[0].folder);
      paint();
    },
    finish,
  };
  void actions[target.dataset.fs]?.();
}

/** Saves the search choice before anything is installed; false, with the reason on its row, when it cannot be saved. */
async function saveSearchChoice() {
  if (!state.embedding || willCopy()) return true;
  const checked = checkedSelection(state.embedding.selection);
  try {
    if (checked.error) throw new Error(checked.error);
    await saveEmbeddingChoice(checked.value);
    return true;
  } catch (error) {
    state.embedding.error = error.message;
    state.openRows.add("embedding");
    paint();
    return false;
  }
}

async function connectAndFinish() {
  state.failedTools = await connectTools(state.tools);
  await startHistory(state.history).catch(() => {});
  await finish();
}

/** The press on this screen is the yes: starts the install (only what is missing) and shows its steps (onboarding view). */
async function finish() {
  // The server first: a failure here leaves nothing half made and the built-in database one press away
  if (state.storage === "private" && !willCopy() && !state.isStorageReady) return setUpStorage();
  // Ready earlier is not ready now: its folder may be gone since
  if (state.storage === "private" && !willCopy() && (await apiFetch("/api/database/private").catch(() => null))?.isSetUp === false) {
    Object.assign(state, { isStorageReady: false, screen: "database", databaseRun: { phase: "failed", error: "stopped" } });
    return paint(true);
  }
  // Picked without pressing its button: an earlier choice must not stay behind
  if (state.storage === "builtin") await post("/api/database/private/use-builtin", {}).catch(() => {});
  // On a new install every screen is new: store the trial introductions as seen
  await loadTrialFeatures();
  for (const feature of knownFeatures().filter((item) => item.stage === "trial" && !item.isSeen)) await saveFeature(feature.id).catch(() => {});
  // A run already going, or a failed start, is shown by the onboarding view itself
  await post("/api/onboarding/flow", {}).catch(() => {});
  navigateTo("onboarding");
}

async function checkServer(useExisting) {
  const { host, port, database, user, password } = state.serverForm;
  const tls = host === "localhost" || host.startsWith("127.") || host === "::1" ? "off" : "require";
  try {
    state.serverAnswer = (await post("/api/database/new-brain", { address: { host, port: Number(port), database, user, tls }, password, useExisting }, { timeoutMs: 120000 }));
  } catch (error) {
    showToast(error.message, "err");
  }
  paint();
}

async function setUpStorage() {
  state.screen = "database";
  state.databaseRun = { phase: "installing", step: "download", percent: null };
  paint(true);
  await post("/api/database/private/setup", {}).catch((error) => void (state.databaseRun = { phase: "failed", error: "other" }));
  while (state?.screen === "database" && state.databaseRun.phase === "installing") {
    await wait(1000);
    const view = await apiFetch("/api/database/private", { signal: state.signal }).catch(() => null);
    if (!view || state?.screen !== "database") continue;
    // Nothing is running any more and nothing said why: waiting longer would never end
    state.databaseRun = view.run.phase === "idle" ? { phase: "failed", error: "stopped" } : view.run;
    paint();
  }
  if (state?.databaseRun.phase !== "ready") return paint();
  state.isStorageReady = true;
  await finish();
}

async function useBuiltinStorage() {
  state.storage = "builtin";
  state.screen = "plan";
  await post("/api/database/private/cancel", {}).catch(() => {});
  await post("/api/database/private/use-builtin", {});
  await finish();
}

function onChange(event) {
  if (event.target.dataset.fsDb) {
    state.serverForm[event.target.dataset.fsDb] = event.target.value.trim();
    state.serverAnswer = null; // another address has not been checked
    return;
  }
  if (event.target.matches('input[name="fs-storage"]')) {
    state.storage = event.target.value;
    if (state.storage === "builtin") void post("/api/database/private/use-builtin", {}).catch(() => {});
    return paint();
  }
  if (state.embedding && applyEmbeddingEvent(event, state.root, state.embedding.selection)) {
    state.embedding.error = null;
    const summary = state.root.querySelector('[data-fs-row="embedding"] .fs-row-text small');
    if (summary) summary.textContent = selectionSummary(state.embedding.view, state.embedding.selection);
    return;
  }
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

/** Set by a screen that already got the yes to look at this PC: the next opening skips the welcome. */
let shouldStartAtCheck = false;
export const startFirstSetupAtCheck = () => void (shouldStartAtCheck = true);

export async function renderFirstSetup(root, ctx) {
  if (ctx.refresh && state) return;
  state = { root, signal: ctx.signal, screen: "welcome", discovery: null, plan: null, tools: [], history: [], sessionStorage: { isSessionStorageOn: null, isSecretMaskingOn: null }, openRows: new Set(), revealed: new Set(), justRevealed: new Set(), isScanning: false, isBrainSkipped: false, embedding: null, applied: null, failedTools: [], error: null, failureCode: null, retry: null, privateServer: null, storage: "builtin", isStorageReady: false, databaseRun: null, serverForm: { host: "localhost", port: "5432", database: "", user: "", password: "" }, serverAnswer: null };
  root.onclick = onClick;
  root.onchange = onChange;
  root.oninput = (event) => void (event.target.matches("[data-embedding-url]") && onChange(event));
  if (!shouldStartAtCheck) return paint(true);
  shouldStartAtCheck = false;
  await scan();
}
