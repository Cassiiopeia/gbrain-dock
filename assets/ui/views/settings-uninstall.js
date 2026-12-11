// Bottom "Remove" section of the settings view. [Uninstall] opens a modal; the user picks what to delete and, for data removal, types the product name to enable [Delete].

import { apiFetch, closeModal, esc, fmtBytes, openModal, productName, showToast } from "../core.js";
import { t } from "../i18n.js";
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
};

export function uninstallSectionHtml() {
  return sectionHtml({ title: t("settingsUninstall.sectionTitle"), id: "set-sec-uninstall" }, [
    rowHtml({
      label: t("settingsUninstall.rowLabel"),
      help: t("settingsUninstall.rowHelp", { product: productName() }),
      control: `<button id="uninstall-open" class="btn btn-danger" type="button">${t("settingsUninstall.openButton")}</button>`,
    }),
  ]);
}

function optionHtml(option) {
  const isDanger = option.key === "brain";
  const where = `${option.paths.join(", ")}${option.bytes === null ? "" : ` · ${fmtBytes(option.bytes)}`}`;
  return `<label class="uninstall-option is-disabled" data-danger="${isDanger ? "1" : "0"}">
    <input type="checkbox" class="uninstall-choice" value="${esc(option.key)}" disabled>
    <span class="uninstall-option-body">
      <span class="uninstall-option-title">${esc(t(option.label))}</span>
      <span class="uninstall-option-meta mono">${esc(where)}</span>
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
      <div id="uninstall-confirm-box" class="uninstall-confirm-box hidden">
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
  const confirmBox = document.getElementById("uninstall-confirm-box");
  const input = document.getElementById("uninstall-confirm");
  const submitBtn = submitButton();
  const radios = [...modalBody.querySelectorAll('input[name="uninstall-mode"]')];
  const boxes = [...modalBody.querySelectorAll(".uninstall-choice")];

  const isWiping = () => modalBody.querySelector('input[name="uninstall-mode"]:checked')?.value === "wipe";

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
    confirmBox.classList.toggle("hidden", !wiping);
    if (wiping) {
      submitBtn.classList.remove("btn-primary");
      submitBtn.classList.add("uninstall-delete-btn");
      submitBtn.disabled = input.value.trim().toLowerCase() !== view.confirmName.toLowerCase();
    } else {
      submitBtn.classList.remove("uninstall-delete-btn");
      submitBtn.classList.add("btn-primary");
      submitBtn.disabled = false;
    }
  };

  for (const radio of radios) {
    radio.addEventListener("change", () => {
      syncState();
      if (isWiping()) input.focus();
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
  syncState();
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
  // Program-only removal skips the input field but still sends the confirm name the server contract requires.
  const confirm = wiping ? input.value : confirmName;
  for (const element of controls) element.disabled = true;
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
    for (const element of controls) element.disabled = false;
    const nowWiping = document.querySelector('#modal-body input[name="uninstall-mode"]:checked')?.value === "wipe";
    for (const box of document.querySelectorAll(".uninstall-choice")) box.disabled = !nowWiping;
    submitButton().disabled = nowWiping && input.value.trim().toLowerCase() !== confirmName.toLowerCase();
  }
}

export function bindUninstallSection(root) {
  root.querySelector("#uninstall-open")?.addEventListener("click", () => void openUninstallModal());
}
