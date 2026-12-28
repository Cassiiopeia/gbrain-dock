// Settings sections: session storage, automatic run schedule and document indexing. Values are changed only on this screen; other screens link here via their "change settings" action.

import { saveFailingHtml } from "./dashboard-session-cards.js";
import { apiFetch, esc, renderCurrentView, showToast } from "../core.js";
import { t } from "../i18n.js";
import { CONCEPTS } from "./concepts.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml, toggleHtml } from "./set-rows.js";

const DAYS = [["mon", t("settingsSections.dayMon")], ["tue", t("settingsSections.dayTue")], ["wed", t("settingsSections.dayWed")], ["thu", t("settingsSections.dayThu")], ["fri", t("settingsSections.dayFri")], ["sat", t("settingsSections.daySat")], ["sun", t("settingsSections.daySun")]];
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Session storage: live saving and secret masking. `capture` is the answer of GET /api/capture. */
export function storeSectionHtml(capture) {
  return sectionHtml({ title: t("settingsSections.storeTitle"), concept: "store", about: CONCEPTS.store.about, id: "set-sec-store" }, [
    rowHtml({ icon: SETTING_ICONS.liveSave, label: t("settingsSections.storeLiveLabel"), help: t("settingsSections.storeLiveHelp"), extra: capture.autoSave.isOn && capture.autoSave.failure ? `<p class="set-help">${saveFailingHtml(capture.autoSave.failure)}</p>` : "", control: toggleHtml("set-store-sessions", capture.sessions && capture.autoSave.isOn, t("settingsSections.storeLiveLabel")) }),
    rowHtml({ icon: SETTING_ICONS.maskSecrets, label: t("settingsSections.maskLabel"), help: capture.maskSecrets ? t("settingsSections.maskHelp") : t("firstRunSessions.noteMaskedOff"), control: toggleHtml("set-store-mask", capture.maskSecrets, t("settingsSections.maskLabel")) }),
    rowHtml({ icon: SETTING_ICONS.skipFilter, label: t("settingsSections.skipNonConversationsLabel"), help: t("settingsSections.skipNonConversationsHelp"), control: toggleHtml("set-store-skip", capture.shouldSkipNonConversations, t("settingsSections.skipNonConversationsLabel")) }),
  ]);
}

async function saveCapture(patch) {
  try {
    await apiFetch("/api/capture", { method: "POST", body: JSON.stringify(patch) });
    showToast(t("settingsSections.captureSaved"));
  } catch (error) {
    showToast(error.message, "err");
  }
  await renderCurrentView();
}

export function bindStoreSection() {
  document.getElementById("set-store-sessions")?.addEventListener("change", (event) => void saveCapture({ sessions: event.target.checked, autoSave: event.target.checked }));
  document.getElementById("set-store-mask")?.addEventListener("change", (event) => void saveCapture({ maskSecrets: event.target.checked }));
  document.getElementById("set-store-skip")?.addEventListener("change", (event) => void saveCapture({ shouldSkipNonConversations: event.target.checked }));
}

/** Automatic run schedule: enabled flag, days and times shared by document indexing and session summaries. `schedule` is { enabled, days, times } from the settings. */
export function scheduleSectionHtml(schedule) {
  const days = new Set(schedule.days);
  const off = schedule.enabled ? "" : "disabled";
  const chips = DAYS.map(([id, label]) => `<label class="seg"><input class="sch-day" type="checkbox" value="${id}" aria-label="${t("settingsSections.dayAria", { day: label })}" ${days.has(id) ? "checked" : ""} ${off}><span>${label}</span></label>`).join("");
  return sectionHtml({ title: t("settingsSections.scheduleTitle"), about: t("settingsSections.scheduleAbout"), id: "set-sec-schedule" }, [
    rowHtml({ icon: SETTING_ICONS.schedule, label: t("settingsSections.scheduleEnabledLabel"), help: t("settingsSections.scheduleEnabledHelp"), control: toggleHtml("sch-enabled", schedule.enabled, t("settingsSections.scheduleEnabledLabel")) }),
    rowHtml({ icon: SETTING_ICONS.days, label: t("settingsSections.daysLabel"), control: `<div class="segmented day-chips" role="group" aria-label="${t("settingsSections.daysLabel")}">${chips}</div>` }),
    rowHtml({ icon: SETTING_ICONS.time, label: t("settingsSections.timesLabel"), help: t("settingsSections.timesHelp"), forId: "sch-times", control: `<input id="sch-times" class="input mono time" type="text" value="${esc(schedule.times.join(", "))}" placeholder="12:00, 17:20" ${off}>` }),
  ]);
}

async function saveSchedule(patch) {
  try {
    await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ schedule: patch }) });
    showToast(t("settingsSections.scheduleSaved"));
  } catch (error) {
    showToast(error.message, "err");
  }
  await renderCurrentView();
}

export function bindScheduleSection(root) {
  root.querySelector("#sch-enabled")?.addEventListener("change", (event) => void saveSchedule({ enabled: event.target.checked }));
  root.querySelector("#sch-times")?.addEventListener("change", (event) => {
    const times = event.target.value.split(/[,;\s]+/).map((time) => time.trim()).filter(Boolean);
    if (!times.length || times.some((time) => !TIME_PATTERN.test(time))) {
      showToast(t("settingsSections.timesInvalid"), "err");
      void renderCurrentView();
      return;
    }
    void saveSchedule({ times });
  });
  for (const box of root.querySelectorAll(".sch-day")) {
    box.addEventListener("change", () => {
      const picked = [...root.querySelectorAll(".sch-day")].filter((el) => el.checked).map((el) => el.value);
      if (!picked.length) {
        showToast(t("settingsSections.daysRequired"), "err");
        void renderCurrentView();
        return;
      }
      void saveSchedule({ days: picked });
    });
  }
}
