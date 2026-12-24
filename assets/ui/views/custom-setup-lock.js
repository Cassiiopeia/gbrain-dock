// Settings fixed by custom setup (its file or an environment variable): listed at the top of Settings, their controls
// read-only, and what was left out of the file shown with the reason.

import { esc } from "../core.js";
import { t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

// Control > the settings it changes; a key also covers everything under it
const CONTROLS = [
  ["#set-port", "port"],
  ["#set-ui-port", "uiPort"],
  ["#set-agent-guide", "agentGuide.settings"],
  ["#set-proxy", "network.proxy"],
  ["#set-noproxy", "network.noProxy"],
  ["#set-cafile", "paths.caFile"],
  ["#set-verifytls", "network.verifyTls"],
  ["#set-npm", "network.npmRegistry"],
  ["#set-ollama-src", "ollama.releaseUrl"],
  ["#set-ollama-url", "ollama.url"],
  ["#set-ollama-remote", "ollama.remote"],
  ["#set-ollama-manage", "ollama.manage"],
  ["#set-gbrain-src", "gbrain.installSource"],
  ["#set-bun-path", "paths.bun"],
  ["#set-gbrain-path", "paths.gbrainCli"],
  ["#set-ollama-path", "paths.ollama"],
  ["#set-external", "update.check"],
  ["#set-upd-src", "update.source"],
  ["#language-picker", "language"],
  ["#sum-enabled", "summarize.enabled"],
  ["#sum-onstart", "summarize.onStart"],
  ["#sum-every", "summarize.everyMinutes"],
  ["#sum-parallel", "summarize.parallel"],
  ["#sum-timeout", "summarize.timeoutSeconds"],
  ["#sum-retention", "summarize.retentionDays"],
  ["#sch-enabled", "schedule.enabled"],
  [".sch-day", "schedule.days"],
  ["#sch-times", "schedule.times"],
  ["#set-store-sessions", "capture.sessions"],
  ["#set-store-sessions", "capture.autoSave"],
  ["#fr-autosave-on", "capture.autoSave"],
  ["#set-store-mask", "capture.maskSecrets"],
  ["#set-store-skip", "capture.shouldSkipNonConversations"],
  ['input[name="set-recall-mode"]', "recall.mode", "recall.enabled"],
  ["#set-recall-timeout", "recall.timeoutMs"],
  ["#set-recall-limit", "recall.limit"],
  ["#set-recall-pause", "recall.pauseSeconds"],
  ["#llm-provider, #llm-none", "ai.provider"],
  ["#llm-model, #llm-oa-model", "ai.model"],
  ["#llm-base-url", "ai.baseUrl"],
  ["#llm-claude-bin", "ai.claudeBin"],
];

const isSameOrUnder = (key, parent) => key === parent || key.startsWith(`${parent}.`);
const noteOf = (source) => t(source === "env" ? "customSetup.env" : "customSetup.locked");

export function customSetupSectionHtml(customSetup) {
  const fixed = customSetup?.fixed ?? [];
  const problems = customSetup?.problems ?? [];
  if (!fixed.length && !problems.length) return "";
  return sectionHtml({ title: t("customSetup.title"), about: t("customSetup.about"), id: "set-sec-custom-setup" }, [
    ...fixed.map(({ key, source }) => rowHtml({ icon: SETTING_ICONS.fixedByPolicy, label: key, help: noteOf(source) })),
    ...problems.map(({ reason, key, where }) => rowHtml({ icon: SETTING_ICONS.ignored, label: key ?? where, help: `${t(`customSetup.problem.${reason}`)}${key ? ` (${where})` : ""}`, chip: { text: t("customSetup.ignored"), cls: "pill-warn" } })),
  ]);
}

function lock(element, source) {
  element.disabled = true;
  element.classList.add("custom-locked");
  element.title = noteOf(source);
  const text = element.closest(".set-row")?.querySelector(".set-text") ?? element.closest(".field");
  if (!text || text.querySelector(".custom-note")) return;
  text.insertAdjacentHTML("beforeend", `<div class="set-help custom-note">${esc(noteOf(source))}</div>`);
}

/** Cards draw themselves later and again after a save: every new control is locked as it appears. */
export function applyCustomSetupLocks(root, customSetup) {
  const fixed = customSetup?.fixed ?? [];
  if (!fixed.length) return;
  const run = () => {
    for (const [selector, ...keys] of CONTROLS) {
      const entry = fixed.find(({ key }) => keys.some((own) => isSameOrUnder(own, key) || isSameOrUnder(key, own)));
      if (!entry) continue;
      for (const element of root.querySelectorAll(selector)) if (!element.disabled || !element.title) lock(element, entry.source);
    }
  };
  run();
  new MutationObserver(run).observe(root, { childList: true, subtree: true });
}
