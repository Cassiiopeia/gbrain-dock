// Settings section "Memory search": how AI tools search the brain for each prompt (mode, time limit, result count, rest after a slow search) and the way back to the defaults.

import { apiFetch, renderCurrentView, showToast } from "../core.js";
import { t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml, segmentedHtml } from "./set-rows.js";

/** Number fields: id suffix, row icon, key of the recall state, allowed range. */
const NUMBER_FIELDS = [
  { id: "timeout", icon: SETTING_ICONS.timeLimit, key: "timeoutSeconds", min: 1, max: 25 },
  { id: "limit", icon: SETTING_ICONS.resultCount, key: "limit", min: 1, max: 20 },
  { id: "pause", icon: SETTING_ICONS.rest, key: "pauseSeconds", min: 0, max: 600 },
];

/** `capture` is the answer of GET /api/capture; its `recall` part is shown. */
export function recallSectionHtml(capture) {
  const { recall } = capture;
  const modes = [["always", t("settingsRecall.modeAlways")], ["when_needed", t("settingsRecall.modeWhenNeeded")], ["off", t("settingsRecall.modeOff")]];
  const isOff = recall.mode === "off";
  const numberRow = ({ id, icon, key, min, max }) => rowHtml({
    icon,
    label: t(`settingsRecall.${id}Label`),
    help: t(`settingsRecall.${id}Help`),
    forId: `set-recall-${id}`,
    control: `<input id="set-recall-${id}" class="input mono time" type="number" min="${min}" max="${max}" step="1" value="${recall[key]}" ${isOff ? "disabled" : ""}>`,
  });
  return sectionHtml({ title: t("settingsRecall.title"), about: t("settingsRecall.about"), id: "set-sec-recall" }, [
    rowHtml({ icon: SETTING_ICONS.searchMode, label: t("settingsRecall.modeLabel"), help: t("settingsRecall.modeHelp"), control: segmentedHtml("set-recall-mode", modes, recall.mode, { label: t("settingsRecall.modeLabel") }) }),
    ...NUMBER_FIELDS.map(numberRow),
    rowHtml({ icon: SETTING_ICONS.restoreDefaults, label: t("settingsRecall.resetLabel"), help: t("settingsRecall.resetHelp"), control: `<button id="set-recall-reset" class="btn btn-sm" type="button">${t("settingsRecall.resetButton")}</button>` }),
  ]);
}

async function saveRecall(patch) {
  try {
    await apiFetch("/api/capture", { method: "POST", body: JSON.stringify({ recall: patch }) });
    showToast(t("settingsRecall.saved"));
  } catch (error) {
    showToast(error.message, "err");
  }
  await renderCurrentView();
}

export function bindRecallSection() {
  for (const radio of document.querySelectorAll('input[name="set-recall-mode"]')) {
    radio.addEventListener("change", () => void saveRecall({ mode: radio.value }));
  }
  for (const { id, key, min, max } of NUMBER_FIELDS) {
    document.getElementById(`set-recall-${id}`)?.addEventListener("change", (event) => {
      const value = Number(event.target.value);
      if (!Number.isInteger(value) || value < min || value > max) {
        showToast(t("settingsRecall.rangeInvalid", { min, max }), "err");
        void renderCurrentView();
        return;
      }
      void saveRecall({ [key]: value });
    });
  }
  document.getElementById("set-recall-reset")?.addEventListener("click", () => void saveRecall({ isReset: true }));
}
