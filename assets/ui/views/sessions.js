// Sessions view: stored sessions, session summary (run now and progress), per-tool status, filtered list. Schedule and settings live in the settings view.

import { isReducedMotion } from "../motion.js";
import { LOCALE, t } from "../i18n.js";
import { apiFetch, esc, fmtTime, navigateTo, renderCurrentView, showToast } from "../core.js";
import { skelCard, skelTable, slot } from "../loader.js";
import { nextRunSlotHtml, mountNextRun } from "./next-run.js";
import { rowHtml, sectionHtml } from "./set-rows.js";
import { mountSessionsCleanup, sessionsCleanupSlotHtml } from "./sessions-cleanup.js";
import { bindSessionList, sessionListHtml, sessionQuery } from "./sessions-list.js";
import { mountProgressCard, progressCardHtml, progressSlotHtml } from "./summarize-progress.js";
import { mountBackfill } from "./backfill.js";

const NO_DATA = "-";
const num = (value) => value.toLocaleString(LOCALE);

const navButton = (view, label, focus = "") => `<button class="btn btn-sm" type="button" data-nav-view="${view}" ${focus ? `data-focus="${focus}"` : ""}>${label}</button>`;

function storeHtml({ totals }, pastCount = 0) {
  if (totals.sessions === 0) {
    return sectionHtml({ title: t("sessions.statusTitle"), concept: "store" }, [
      rowHtml({ label: pastCount ? t("sessions.pastWaiting", { count: num(pastCount) }) : t("sessions.noStoredSessions"), help: t("sessions.noStoredHelp"), control: pastCount ? `<button class="btn btn-primary btn-sm" type="button" data-import-past>${t("sessions.importPast")}</button>` : `${navButton("harnesses", t("sessions.connectTools"))}${navButton("settings", t("sessions.changeSettings"), "set-sec-store")}` }),
    ]);
  }
  return sectionHtml({ title: t("sessions.statusTitle"), concept: "store" }, [
    rowHtml({ label: t("sessions.storedSessions"), help: t("sessions.storedSessionsHelp"), control: `<span class="set-value">${num(totals.sessions)}</span>` }),
    rowHtml({ label: t("sessions.newestStored"), control: `<span class="mono">${totals.newestAt ? esc(fmtTime(totals.newestAt)) : NO_DATA}</span>` }),
    rowHtml({ label: t("sessions.storeSettings"), help: t("sessions.storeSettingsHelp"), control: navButton("settings", t("sessions.changeSettings"), "set-sec-store") }),
  ]);
}

function summaryHtml({ totals }) {
  return sectionHtml({ title: t("sessions.summaryTitle"), concept: "summary" }, [
    rowHtml({ label: t("sessions.summarized"), help: t("sessions.summarizedHelp"), control: `<span class="set-value">${num(totals.summarized)}</span>` }),
    rowHtml({ label: t("sessions.pending"), help: t("sessions.pendingHelp"), control: `<span class="set-value">${num(totals.pending)}</span>` }),
    rowHtml({
      label: t("sessions.summarizeNow"),
      help: t("sessions.summarizeNowHelp"),
      control: `<button id="ses-run-summarize" class="btn btn-primary btn-sm" type="button" data-run-start>${t("sessions.summarizeNow")}</button>${navButton("settings", t("sessions.summarySettings"), "set-sec-summary")}`,
    }),
  ]);
}

function toolsHtml({ tools }) {
  if (!tools.length) return "";
  return sectionHtml({ title: t("sessions.sessionsByTool") }, tools.map((tool) => rowHtml({
    label: tool.tool || NO_DATA,
    help: t("sessions.toolCounts", { stored: num(tool.sessions), summarized: num(tool.summarized), pending: num(tool.pending) }),
    chip: tool.pending ? { text: t("sessions.pendingChip", { count: num(tool.pending) }), cls: "pill-warn" } : null,
    control: `<span class="mono muted" title="${t("sessions.newestStoredTitle")}">${tool.newestAt ? esc(fmtTime(tool.newestAt)) : NO_DATA}</span>`,
  })));
}

/** The progress card is drawn at once; a refused start (a run is going) leaves the card following the run that is going. */
async function runSummarize(root, button, signal) {
  button.disabled = true;
  const card = root.querySelector("#sum-progress");
  card.innerHTML = progressCardHtml(null, "summary");
  // The card sits above the button: bring it into sight
  card.scrollIntoView({ block: "nearest", behavior: isReducedMotion() ? "auto" : "smooth" });
  try {
    await apiFetch("/api/capture/summarize", { method: "POST", body: "{}" });
  } catch (error) {
    showToast(error.message, "err");
    if (error.code !== "already_running") {
      card.innerHTML = "";
      button.disabled = false;
      return;
    }
  }
  await mountProgressCard(card, signal, { scope: "summary", starting: true });
  await renderCurrentView();
}

export async function renderSessions(root, ctx) {
  ctx.frame(`
    ${nextRunSlotHtml()}
    <div class="sec-group" id="ses-sec-store" data-section>
      ${progressSlotHtml()}
      ${slot("sessions-status", skelCard(3))}
    </div>
    <div id="ses-sec-summary" data-section>${slot("sessions-summary", skelCard(3))}</div>
    <div id="ses-sec-tools" data-section>${slot("sessions-tools", skelCard(3))}</div>
    <div id="ses-sec-cleanup" data-section>${slot("sessions-cleanup", sessionsCleanupSlotHtml())}</div>
    <div id="ses-sec-backfill" data-section><div id="bf-root"></div></div>
    <div id="ses-sec-list" data-section>${slot("sessions-list", skelTable(6))}</div>
  `);
  void mountNextRun(root.querySelector("#next-run"), ctx.signal);
  void mountProgressCard(root.querySelector("#sum-progress"), ctx.signal, { scope: "summary" });
  void mountBackfill(root.querySelector("#bf-root"), { signal: ctx.signal });
  await Promise.all([
    ctx.card(root.querySelector("#sessions-status"), {
      key: "sessions:overview",
      label: t("sessions.overviewLabel"),
      alsoFills: [root.querySelector("#sessions-summary"), root.querySelector("#sessions-tools")],
      load: async (signal) => {
        const overview = await apiFetch("/api/sessions?limit=1", { signal });
        const preview = overview.totals.sessions === 0 ? await apiFetch("/api/backfill/preview", { signal }).catch(() => null) : null;
        return { ...overview, pastCount: preview?.totals.pending ?? 0 };
      },
      render: (overview, element) => {
        element.innerHTML = storeHtml(overview, overview.pastCount);
        element.querySelector("[data-import-past]")?.addEventListener("click", () => root.querySelector("#ses-sec-backfill").scrollIntoView({ block: "start" }));
        root.querySelector("#sessions-summary").innerHTML = summaryHtml(overview);
        root.querySelector("#sessions-tools").innerHTML = toolsHtml(overview);
        for (const nav of root.querySelectorAll("[data-nav-view]")) nav.addEventListener("click", () => void navigateTo(nav.dataset.navView, nav.dataset.focus ? { focusId: nav.dataset.focus } : undefined));
        const run = root.querySelector("#ses-run-summarize");
        // A run that is going already has its stop button on the card: starting another is refused.
        run.disabled = Boolean(root.querySelector("#sum-progress [data-stop-run]"));
        run.addEventListener("click", () => void runSummarize(root, run, ctx.signal));
      },
    }),
    mountSessionsCleanup(root.querySelector("#sessions-cleanup"), ctx),
    ctx.card(root.querySelector("#sessions-list"), {
      label: t("sessions.listLabel"),
      load: (signal) => apiFetch(`/api/sessions?${sessionQuery()}`, { signal }),
      render: (overview, element) => {
        element.innerHTML = `
          <section class="set-section concept-store">
            <h3 class="set-heading">${t("sessions.listLabel")}<span class="set-about">${t("sessions.listAbout")}</span></h3>
            <div class="card">${sessionListHtml(overview)}</div>
          </section>`;
        bindSessionList(element, overview, ctx);
      },
    }),
  ]);
}
