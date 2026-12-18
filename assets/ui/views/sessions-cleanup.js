// Sessions screen: stored sessions that are no conversation of a person (runs a tool made for itself, greetings only).
// The plan comes from the engine; nothing is removed before a yes, and gbrain keeps the pages so they can be put back.

import { LOCALE, t } from "../i18n.js";
import { apiFetch, closeModal, esc, openModal, renderCurrentView, showToast, withBusy } from "../core.js";
import { skelCard } from "../loader.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

const num = (value) => value.toLocaleString(LOCALE);

/** The reasons in the order they are listed; each text is looked up when it is shown (the app language can change). */
const REASONS = [
  ["tool-folder", () => t("sessionsCleanup.reasonToolFolder")],
  ["tool-instruction", () => t("sessionsCleanup.reasonToolInstruction")],
  ["greeting-only", () => t("sessionsCleanup.reasonGreetingOnly")],
  ["empty", () => t("sessionsCleanup.reasonEmpty")],
];

export const sessionsCleanupSlotHtml = () => skelCard(2);

function reasonListHtml(plan) {
  const items = REASONS.filter(([reason]) => plan.byReason[reason] > 0).map(([reason, text]) => `<li><strong>${num(plan.byReason[reason])}</strong> ${esc(text())}</li>`);
  return `<ul class="brain-files">${items.join("")}</ul>`;
}

/** Removes what the plan listed; a session that could not be removed stays for the next cleanup. */
async function removeSessions(button) {
  await withBusy(button, async () => {
    try {
      const result = await apiFetch("/api/sessions/cleanup", { method: "POST", body: "{}" });
      const text = result.failures.length
        ? t("sessionsCleanup.removedPartly", { sessions: num(result.removedSessions), failed: num(result.failures.length) })
        : t("sessionsCleanup.removed", { sessions: num(result.removedSessions), hours: result.restoreHours });
      showToast(text, result.failures.length ? "err" : "ok");
    } catch (error) {
      showToast(error.message, "err");
    }
    closeModal();
    await renderCurrentView();
  });
}

function confirmRemoval(plan) {
  openModal({
    title: t("sessionsCleanup.confirmTitle", { count: num(plan.candidates.length) }),
    bodyHtml: `${reasonListHtml(plan)}<p>${esc(t("sessionsCleanup.confirmText", { pages: num(plan.pages), hours: plan.restoreHours }))}</p>`,
    footerButtons: [
      { label: t("sessionsCleanup.cancel"), onClick: closeModal },
      { label: t("sessionsCleanup.confirmButton"), cls: "btn-danger", onClick: (event) => void removeSessions(event.target) },
    ],
  });
}

async function putBack(button) {
  await withBusy(button, async () => {
    try {
      const result = await apiFetch("/api/sessions/cleanup/restore", { method: "POST", body: "{}" });
      const text = result.failures.length
        ? t("sessionsCleanup.restoredPartly", { pages: num(result.restoredPages), failed: num(result.failures.length) })
        : t("sessionsCleanup.restored", { pages: num(result.restoredPages) });
      showToast(text, result.failures.length ? "err" : "ok");
    } catch (error) {
      showToast(error.message, "err");
    }
    await renderCurrentView();
  });
}

/** Nothing to remove and nothing to put back: the section is not shown at all. */
function cleanupHtml(plan) {
  const rows = [];
  if (plan.candidates.length) {
    rows.push(rowHtml({
      label: t("sessionsCleanup.label"),
      help: t("sessionsCleanup.help", { count: num(plan.candidates.length) }),
      control: `<button class="btn btn-sm" type="button" data-cleanup-review>${t("sessionsCleanup.review")}</button>`,
    }));
  }
  if (plan.restorablePages) {
    rows.push(rowHtml({
      label: t("sessionsCleanup.restoreLabel"),
      help: t("sessionsCleanup.restoreHelp", { pages: num(plan.restorablePages), hours: plan.restoreHours }),
      control: `<button class="btn btn-sm" type="button" data-cleanup-restore>${t("sessionsCleanup.restore")}</button>`,
    }));
  }
  return rows.length ? sectionHtml({ title: t("sessionsCleanup.title"), concept: "store" }, rows) : "";
}

/** Fills the slot of the sessions screen with the cleanup section (or leaves it empty). */
export function mountSessionsCleanup(element, ctx) {
  return ctx.card(element, {
    label: t("sessionsCleanup.loadLabel"),
    load: (signal) => apiFetch("/api/sessions/cleanup", { signal }),
    render: (plan, target) => {
      target.innerHTML = cleanupHtml(plan);
      target.querySelector("[data-cleanup-review]")?.addEventListener("click", () => confirmRemoval(plan));
      target.querySelector("[data-cleanup-restore]")?.addEventListener("click", (event) => void putBack(event.currentTarget));
    },
  });
}
