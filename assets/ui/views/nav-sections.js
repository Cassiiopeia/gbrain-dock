// Sidebar sub-index: the open screen's section names sit under its menu entry; a click scrolls to the section
// and the current section follows the scroll.

import { t } from "../i18n.js";
import { icon, SETTING_ICONS } from "../icons.js";

/** Sections per screen (id, name, icon on the settings screen). Names match the screen's section titles; the ids are on the frame's `data-section` elements. */
const SECTIONS = {
  folders: [
    ["idx-sec-status", t("navsec.status")],
    ["idx-sec-run", t("navsec.indexNow")],
    ["idx-sec-folders", t("navsec.folders")],
  ],
  sessions: [
    ["ses-sec-store", t("navsec.status")],
    ["ses-sec-summary", t("navsec.summary")],
    ["ses-sec-tools", t("navsec.tools")],
    ["ses-sec-backfill", t("navsec.backfill")],
    ["ses-sec-list", t("navsec.list")],
  ],
  settings: [
    ["set-nav-language", t("settings.languageTitle"), SETTING_ICONS.language],
    ["set-nav-guide", t("guide.settingsTitle"), SETTING_ICONS.guide],
    ["set-nav-llm", t("settings.llmLabel"), SETTING_ICONS.llm],
    ["set-nav-embedding", t("embedding.title"), SETTING_ICONS.embedding],
    ["set-nav-store", t("settingsSections.storeTitle"), SETTING_ICONS.liveSave],
    ["set-nav-summary", t("aiSettings.summaryTitle"), SETTING_ICONS.summaries],
    ["set-nav-schedule", t("settingsSections.scheduleTitle"), SETTING_ICONS.schedule],
    ["set-nav-network", t("settings.01"), SETTING_ICONS.network],
    ["set-nav-general", t("settings.generalTitle"), SETTING_ICONS.general],
    ["set-nav-database", t("database.title"), SETTING_ICONS.database],
    ["set-nav-backup", t("backup.title"), SETTING_ICONS.backup],
    ["set-nav-storage", t("settings.storageTitle"), SETTING_ICONS.storage],
    ["set-nav-uninstall", t("settingsUninstall.sectionTitle"), SETTING_ICONS.remove],
  ],
};

/** Where a section counts as started, below the fixed header (px). */
const SPY_OFFSET = 96;

let stopSpy = null;

function targetOf(id) {
  return document.getElementById(id);
}

function markActive(list, id) {
  for (const button of list.querySelectorAll(".nav-sub-item")) {
    const on = button.dataset.target === id;
    button.classList.toggle("is-active", on);
    if (on) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

function currentId(items) {
  const page = document.documentElement;
  const atEnd = page.scrollHeight > window.innerHeight + 8 && window.innerHeight + window.scrollY >= page.scrollHeight - 4;
  let current = items[0][0];
  for (const [id] of items) {
    const element = targetOf(id);
    if (!element || !element.offsetHeight) continue;
    if (atEnd || element.getBoundingClientRect().top <= SPY_OFFSET) current = id;
  }
  return current;
}

function startSpy(list, items) {
  let frame = 0;
  const update = () => {
    frame = 0;
    markActive(list, currentId(items));
  };
  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  update();
  return () => {
    window.removeEventListener("scroll", onScroll);
    if (frame) cancelAnimationFrame(frame);
  };
}

/** Draws the sub-index of the open screen; a screen without one only loses the previous index. */
export function mountNavSections(view) {
  stopSpy?.();
  stopSpy = null;
  for (const old of document.querySelectorAll(".nav-sub")) old.remove();
  const items = SECTIONS[view];
  const parent = document.querySelector(`.nav-item[data-view="${view}"]`);
  if (!items || !parent) return;

  const list = document.createElement("div");
  list.className = "nav-sub";
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", t("navsec.group", { name: parent.textContent.trim() }));
  for (const [id, label, iconName] of items) {
    const button = document.createElement("button");
    button.className = "nav-sub-item";
    button.type = "button";
    button.dataset.target = id;
    button.textContent = label;
    if (iconName) button.insertAdjacentHTML("afterbegin", icon(iconName));
    list.append(button);
  }
  list.addEventListener("click", (event) => {
    const button = event.target.closest(".nav-sub-item");
    if (!button) return;
    const section = targetOf(button.dataset.target);
    if (!section) return;
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
    markActive(list, button.dataset.target);
  });
  parent.after(list);
  stopSpy = startSpy(list, items);
}
