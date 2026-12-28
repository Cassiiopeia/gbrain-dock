// Bottom "Remove" section of the settings view. [Delete everything] opens a modal; the user picks what to delete and, for every kind of removal, types the product name once the plan is shown.

import { apiFetch, closeModal, esc, fmtBytes, openModal, productName, showToast } from "../core.js";
import { t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

const UNINSTALL_LABELS = {
  title: t("settingsUninstall.title", { product: productName() }),
  heading: t("settingsUninstall.heading"),
  headingNote: t("settingsUninstall.headingNote"),
  keepTitle: t("settingsUninstall.keepTitle"),
  keepNote: t("settingsUninstall.keepNote"),
  wipeTitle: t("settingsUninstall.wipeTitle"),
  wipeNote: t("settingsUninstall.wipeNote"),
  summaryCount: t("settingsUninstall.summaryCount"),
  ok: t("settingsUninstall.ok"),
  cancel: t("settingsUninstall.cancel"),
  planDeleteTitle: t("settingsUninstall.planDeleteTitle"),
  planKeepTitle: t("settingsUninstall.planKeepTitle"),
};

// The last plan the engine answered: the backup it needs may not fit on the disk, which blocks the delete button
let isSpaceMissing = false;
// The button stays off until the plan of the current choices is on screen (nothing is removed unseen)
let isPlanReady = false;
// A started removal ends the size polling: it must not switch the locked controls back on
let isRemoving = false;

/** How often pending folder sizes are asked for again. */
const SIZE_POLL_MS = 500;

function sizeText(item) {
  if (item.sizePending) return t("settings.calculating");
  if (item.sizeFailed) return t("settingsUninstall.sizeUnknown");
  return item.bytes === null ? null : fmtBytes(item.bytes);
}

function itemMeta(item, extra) {
  const parts = [item.path, sizeText(item), extra].filter(Boolean);
  return parts.length ? `<span class="uninstall-option-meta mono">${esc(parts.join(" · "))}</span>` : "";
}

function planListHtml(title, items, isKeep) {
  if (!items.length) return "";
  const rows = items.map((item) => `<li><span class="uninstall-option-title">${esc(item.label)}</span>${itemMeta(item, isKeep ? item.reason : null)}</li>`).join("");
  return `<div class="uninstall-plan-group"><h5 class="uninstall-plan-title">${esc(title)}</h5><ul class="uninstall-plan-list">${rows}</ul></div>`;
}

function planHtml(plan) {
  const backup = plan.backup;
  const backupSize = sizeText({ bytes: backup.bytes, sizePending: backup.isSizePending, sizeFailed: backup.isSizeFailed });
  const backupLine = !backup.isNeeded ? "" : backup.isEnoughSpace || backup.isSizePending
    ? `<p class="uninstall-plan-backup muted">${esc(t("settingsUninstall.planBackup", { dir: backup.dir, size: backupSize }))}</p>`
    : `<p class="uninstall-plan-backup uninstall-plan-error">${esc(t("settingsUninstall.planNoSpace", { size: fmtBytes(backup.neededBytes), free: fmtBytes(backup.freeBytes ?? 0), dir: backup.dir }))}</p>`;
  return planListHtml(UNINSTALL_LABELS.planDeleteTitle, plan.deletes, false) + planListHtml(UNINSTALL_LABELS.planKeepTitle, plan.keeps, true) + backupLine;
}

export function uninstallSectionHtml(platform) {
  return sectionHtml({ title: t("settingsUninstall.sectionTitle"), id: "set-sec-uninstall" }, [
    rowHtml({
      icon: SETTING_ICONS.remove,
      label: t("settingsUninstall.rowLabel"),
      // Only macOS has an app a person drags to the Trash
      help: t(platform === "darwin" ? "settingsUninstall.rowHelpMac" : "settingsUninstall.rowHelp", { product: productName() }),
      control: `<button id="uninstall-open" class="btn btn-danger" type="button">${t("settingsUninstall.openButton")}</button>`,
    }),
  ]);
}

const optionMeta = (option) => [option.paths.join(", "), sizeText(option)].filter(Boolean).join(" · ");

function optionHtml(option) {
  const isDanger = option.key === "brain";
  return `<label class="uninstall-option is-disabled" data-danger="${isDanger ? "1" : "0"}">
    <input type="checkbox" class="uninstall-choice" value="${esc(option.key)}" disabled>
    <span class="uninstall-option-body">
      <span class="uninstall-option-title">${esc(t(option.label))}</span>
      <span class="uninstall-option-meta mono">${esc(optionMeta(option))}</span>
    </span>
  </label>`;
}

async function openUninstallModal() {
  let view;
  try {
    view = await apiFetch("/api/uninstall/options");
  } catch (error) {
    showToast(error.message, "err");
    return;
  }
  openModal({
    title: UNINSTALL_LABELS.title,
    bodyHtml: `
      <div class="uninstall-hero">
        <img src="/logo.svg" alt="" class="uninstall-hero-icon" width="44" height="44">
        <div class="uninstall-hero-text">
          <h4 class="uninstall-heading">${esc(UNINSTALL_LABELS.heading)}</h4>
          <p class="uninstall-lead muted">${esc(UNINSTALL_LABELS.headingNote)}</p>
        </div>
      </div>
      <div class="uninstall-cards" role="radiogroup" aria-label="${esc(UNINSTALL_LABELS.heading)}">
        <label class="uninstall-card is-selected" data-mode="keep">
          <input type="radio" name="uninstall-mode" value="keep" checked>
          <span class="uninstall-card-body">
            <span class="uninstall-card-title">${esc(UNINSTALL_LABELS.keepTitle)}</span>
            <span class="uninstall-card-note muted">${esc(UNINSTALL_LABELS.keepNote)}</span>
          </span>
        </label>
        <label class="uninstall-card" data-mode="wipe">
          <input type="radio" name="uninstall-mode" value="wipe">
          <span class="uninstall-card-body">
            <span class="uninstall-card-title">${esc(UNINSTALL_LABELS.wipeTitle)}</span>
            <span class="uninstall-card-note muted">${esc(UNINSTALL_LABELS.wipeNote)}</span>
          </span>
        </label>
      </div>
      <div class="uninstall-list" role="group" aria-label="${esc(UNINSTALL_LABELS.summaryCount)}">${view.options.map(optionHtml).join("")}</div>
      <div id="uninstall-plan" class="uninstall-plan" aria-live="polite"></div>
      <div id="uninstall-confirm-box" class="uninstall-confirm-box">
        <label class="set-label" for="uninstall-confirm">${t("settingsUninstall.confirmPrompt", { name: `<strong>${esc(view.confirmName)}</strong>` })}</label>
        <input id="uninstall-confirm" class="input" type="text" autocomplete="off" spellcheck="false" placeholder="${esc(view.confirmName)}">
      </div>
      <div id="uninstall-result" class="set-help" role="status"></div>`,
    footerButtons: [
      { label: UNINSTALL_LABELS.ok, cls: "btn-primary uninstall-submit-btn", onClick: () => void run(view.confirmName) },
      { label: UNINSTALL_LABELS.cancel, onClick: closeModal },
    ],
  });

  const modalBody = document.getElementById("modal-body");
  const input = document.getElementById("uninstall-confirm");
  const submitBtn = submitButton();
  const radios = [...modalBody.querySelectorAll('input[name="uninstall-mode"]')];
  const boxes = [...modalBody.querySelectorAll(".uninstall-choice")];

  const isWiping = () => modalBody.querySelector('input[name="uninstall-mode"]:checked')?.value === "wipe";
  const planBox = document.getElementById("uninstall-plan");

  // Same plan the command prints: what goes, what stays and why, and the backup (read-only call)
  // isQuiet: only the sizes changed, so the button does not blink off in between
  let planRequest = 0;
  let isSizePending = false;
  const refreshPlan = async (isQuiet = false) => {
    const choices = Object.fromEntries(boxes.map((box) => [box.value, isWiping() && box.checked]));
    const request = ++planRequest;
    if (!isQuiet) isPlanReady = false;
    syncState();
    try {
      const plan = await apiFetch("/api/uninstall/plan", { method: "POST", body: JSON.stringify({ choices }) });
      if (request !== planRequest) return;
      planBox.innerHTML = planHtml(plan);
      isSizePending = [...plan.deletes, ...plan.keeps].some((item) => item.sizePending) || !!plan.backup.isSizePending;
      isSpaceMissing = plan.backup.isNeeded && !plan.backup.isSizePending && !plan.backup.isSizeFailed && !plan.backup.isEnoughSpace;
      // The disk space check needs the backup size; a size that cannot be read does not block (the removal checks again)
      isPlanReady = !plan.backup.isSizePending;
    } catch (error) {
      if (request !== planRequest) return;
      planBox.textContent = error.message;
    }
    syncState();
  };

  // Sizes arrive one by one; closing the window ends the polling and stops the measuring
  const watchSizes = async () => {
    let options = view.options;
    const isOpen = () => planBox.isConnected && !document.getElementById("modal-backdrop").classList.contains("hidden");
    while (isOpen() && !isRemoving) {
      await new Promise((resolve) => setTimeout(resolve, SIZE_POLL_MS));
      if (!isOpen() || isRemoving) break;
      if (!isSizePending && !options.some((option) => option.sizePending)) continue;
      try {
        ({ options } = await apiFetch("/api/uninstall/options"));
        for (const option of options) {
          const meta = modalBody.querySelector(`.uninstall-choice[value="${option.key}"] + .uninstall-option-body .uninstall-option-meta`);
          if (meta) meta.textContent = optionMeta(option);
        }
        if (isSizePending && isOpen()) await refreshPlan(true);
      } catch {
        // The sizes stay as shown; the next round asks again
      }
    }
    if (!isRemoving) await apiFetch("/api/uninstall/sizes/stop", { method: "POST", body: "{}" }).catch(() => {});
  };

  const syncState = () => {
    const wiping = isWiping();
    for (const card of modalBody.querySelectorAll(".uninstall-card")) {
      card.classList.toggle("is-selected", card.dataset.mode === (wiping ? "wipe" : "keep"));
    }
    for (const box of boxes) {
      box.disabled = !wiping;
      if (!wiping) box.checked = false;
      box.closest(".uninstall-option")?.classList.toggle("is-disabled", !wiping);
    }
    const isNameTyped = input.value.trim().toLowerCase() === view.confirmName.toLowerCase();
    submitBtn.classList.toggle("btn-primary", !wiping);
    submitBtn.classList.toggle("uninstall-delete-btn", wiping);
    submitBtn.disabled = !isPlanReady || isSpaceMissing || !isNameTyped;
  };

  for (const radio of radios) {
    radio.addEventListener("change", () => {
      syncState();
      void refreshPlan();
    });
    radio.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        radio.checked = true;
        radio.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  }
  for (const box of boxes) {
    box.addEventListener("change", () => void refreshPlan());
    box.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (!box.disabled) {
          box.checked = !box.checked;
          box.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    });
  }
  input.addEventListener("input", syncState);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !submitBtn.disabled) {
      event.preventDefault();
      void run(view.confirmName);
    }
  });
  isSpaceMissing = false;
  isPlanReady = false;
  isRemoving = false;
  syncState();
  void refreshPlan();
  void watchSizes();
  modalBody.querySelector('input[name="uninstall-mode"]:checked')?.focus();
}

const submitButton = () => document.querySelector("#modal-footer .uninstall-submit-btn");

async function run(confirmName) {
  const wiping = document.querySelector('#modal-body input[name="uninstall-mode"]:checked')?.value === "wipe";
  const input = document.getElementById("uninstall-confirm");
  const result = document.getElementById("uninstall-result");
  const controls = document.querySelectorAll("#modal-footer .btn, #modal-body input");
  const choices = Object.fromEntries(
    [...document.querySelectorAll(".uninstall-choice")].map((box) => [box.value, wiping && box.checked]),
  );
  const confirm = input.value;
  for (const element of controls) element.disabled = true;
  isRemoving = true;
  try {
    await apiFetch("/api/uninstall/run", { method: "POST", body: JSON.stringify({ confirm, choices }) });
    result.textContent = t("settingsUninstall.removing");
  } catch (error) {
    // Once removal starts the app exits first, so the response is cut off.
    if (error instanceof TypeError) {
      result.textContent = t("settingsUninstall.removing");
      return;
    }
    result.textContent = error.message;
    isRemoving = false;
    for (const element of controls) element.disabled = false;
    const nowWiping = document.querySelector('#modal-body input[name="uninstall-mode"]:checked')?.value === "wipe";
    for (const box of document.querySelectorAll(".uninstall-choice")) box.disabled = !nowWiping;
    submitButton().disabled = input.value.trim().toLowerCase() !== confirmName.toLowerCase();
  }
}

export function bindUninstallSection(root) {
  root.querySelector("#uninstall-open")?.addEventListener("click", () => void openUninstallModal());
}
