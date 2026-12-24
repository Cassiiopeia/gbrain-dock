// "Reset settings to defaults": a preview of every changed value with a tick each, then the reset with a restore button.

import { apiFetch, closeModal, esc, openModal, renderCurrentView, showToast, withBusy } from "../core.js";
import { LANGUAGES, t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

const DAY_KEYS = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

function valueText(key, value) {
  if (typeof value === "boolean") return t(value ? "settingsReset.on" : "settingsReset.off");
  if (value === null || value === "") return t("settings.none");
  if (key === "language") return value === "system" ? t("follow.system") : (LANGUAGES.find((entry) => entry.id === value)?.name ?? value);
  if (key === "recall.mode") return t(value === "when_needed" ? "settingsRecall.modeWhenNeeded" : "settingsRecall.modeAlways");
  if (key === "schedule.days") return value.map((day) => t(`settingsSections.day${DAY_KEYS[day]}`)).join(", ");
  return Array.isArray(value) ? value.join(", ") : String(value);
}

const changeText = (change) => `${valueText(change.key, change.current)} > ${valueText(change.key, change.fallback)}`;

export function resetSectionHtml() {
  return sectionHtml({ title: t("settingsReset.sectionTitle"), id: "set-sec-reset" }, [
    rowHtml({
      icon: SETTING_ICONS.restoreDefaults,
      label: t("settingsReset.button"),
      help: t("settingsReset.kept"),
      control: `<button id="settings-restore" class="btn btn-sm hidden" type="button">${t("settingsReset.restore")}</button>
        <button id="settings-reset" class="btn btn-sm" type="button">${t("settingsReset.button")}</button>`,
    }),
  ]);
}

/** The page reads settings once per language, so a language change needs a reload. */
function redraw(keys) {
  if (keys.includes("language")) location.reload();
  else void renderCurrentView();
}

async function restore() {
  try {
    const { keys } = await apiFetch("/api/settings/reset/restore", { method: "POST", body: "{}" });
    closeModal();
    showToast(t("settingsReset.restored", { count: keys.length }));
    redraw(keys);
  } catch (error) {
    showToast(error.message, "err");
  }
}

function showDone(changes, result) {
  openModal({
    title: t("settingsReset.doneTitle", { count: result.keys.length }),
    bodyHtml: `
      <ul class="uninstall-plan-list">${changes.map((change) => `<li><span class="uninstall-option-title">${esc(t(`settingsReset.key.${change.key}`))}</span><span class="uninstall-option-meta mono">${esc(changeText(change))}</span></li>`).join("")}</ul>
      <p class="uninstall-plan-backup muted">${esc(t("settingsReset.backup", { file: result.backup }))}</p>
      ${result.keys.some((key) => key === "port" || key === "uiPort") ? `<p class="uninstall-plan-backup">${esc(t("settingsReset.restartNeeded"))}</p>` : ""}`,
    footerButtons: [
      { label: t("settingsReset.restore"), onClick: () => void restore() },
      { label: t("settingsReset.close"), cls: "btn-primary", onClick: () => (closeModal(), redraw(result.keys)) },
    ],
  });
}

async function openPreview() {
  const view = await apiFetch("/api/settings/reset");
  if (!view.changes.length) {
    showToast(t("settingsReset.nothing"));
    return;
  }
  const picked = () => [...document.querySelectorAll(".reset-choice:checked")].map((box) => box.value);
  const submit = async (event) => {
    const keys = picked();
    await withBusy(event.currentTarget, async () => {
      try {
        const result = await apiFetch("/api/settings/reset", { method: "POST", body: JSON.stringify({ keys }) });
        showDone(view.changes.filter((change) => keys.includes(change.key)), result);
      } catch (error) {
        showToast(error.message, "err");
      }
    });
  };
  openModal({
    title: t("settingsReset.button"),
    bodyHtml: `
      <p class="uninstall-lead muted">${esc(t("settingsReset.kept"))}</p>
      <div class="uninstall-list">${view.changes.map((change) => `
        <label class="uninstall-option">
          <input type="checkbox" class="uninstall-choice reset-choice" value="${esc(change.key)}" checked>
          <span class="uninstall-option-body">
            <span class="uninstall-option-title">${esc(t(`settingsReset.key.${change.key}`))}</span>
            <span class="uninstall-option-meta mono">${esc(changeText(change))}</span>
          </span>
        </label>`).join("")}</div>`,
    footerButtons: [
      { label: t("settingsReset.submit"), cls: "btn-primary reset-submit", onClick: (event) => void submit(event) },
      { label: t("settingsUninstall.cancel"), onClick: closeModal },
    ],
  });
  for (const box of document.querySelectorAll(".reset-choice")) {
    box.addEventListener("change", () => (document.querySelector("#modal-footer .reset-submit").disabled = !picked().length));
  }
}

export function bindResetSection(root) {
  const open = root.querySelector("#settings-reset");
  open?.addEventListener("click", () => void withBusy(open, () => openPreview().catch((error) => showToast(error.message, "err"))));
  const restoreButton = root.querySelector("#settings-restore");
  restoreButton?.addEventListener("click", () => void withBusy(restoreButton, restore));
  // Offered as long as the last reset can be undone
  void apiFetch("/api/settings/reset").then((view) => restoreButton?.classList.toggle("hidden", !view.lastReset)).catch(() => {});
}
