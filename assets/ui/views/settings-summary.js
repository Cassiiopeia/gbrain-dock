// Settings section for session summaries: on or off, run at start, interval, parallel sessions and retention.
// Shown when the engine reports summary settings; saved on its own.

import { esc, runAction, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { productName } from "../core.js";
import { CONCEPTS } from "./concepts.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml, toggleHtml } from "./set-rows.js";

const numberInput = (id, value, attrs) => `<input id="${id}" class="input num" type="number" ${attrs} value="${esc(value)}">`;

export function summarySectionHtml(summary) {
  if (!summary) return "";
  const product = productName();
  return sectionHtml({ title: t("aiSettings.summaryTitle"), concept: "summary", about: CONCEPTS.summary.about, id: "set-sec-summary" }, [
    rowHtml({ icon: SETTING_ICONS.summaries, label: t("aiSettings.summaryEnabledLabel"), help: t("aiSettings.summaryEnabledHelp"), control: toggleHtml("sum-enabled", summary.enabled, t("aiSettings.summaryEnabledLabel")) }),
    rowHtml({ icon: SETTING_ICONS.runOnStart, label: t("aiSettings.onStartLabel", { product }), help: t("aiSettings.onStartHelp", { product }), control: toggleHtml("sum-onstart", summary.onStart, t("aiSettings.onStartAria", { product })) }),
    rowHtml({ icon: SETTING_ICONS.interval, label: t("aiSettings.everyLabel"), help: t("aiSettings.everyHelp", { product }), forId: "sum-every", control: numberInput("sum-every", summary.everyMinutes, 'min="0" max="10080" step="1"') }),
    rowHtml({ icon: SETTING_ICONS.parallel, label: t("aiSettings.parallelLabel"), help: t("aiSettings.parallelHelp"), forId: "sum-parallel", control: numberInput("sum-parallel", summary.parallel, 'min="1" max="6" step="1"') }),
    rowHtml({ icon: SETTING_ICONS.timeLimit, label: t("aiSettings.timeoutLabel"), help: t("aiSettings.timeoutHelp"), forId: "sum-timeout", control: numberInput("sum-timeout", summary.timeoutSeconds, 'min="30" max="7200" step="30"') }),
    rowHtml({ icon: SETTING_ICONS.retention, label: t("aiSettings.retentionLabel"), help: t("aiSettings.retentionHelp"), forId: "sum-retention", control: numberInput("sum-retention", summary.retentionDays, 'min="0" max="3650"') }),
    `<div class="set-row set-row-end"><button id="sum-save" class="btn btn-primary btn-sm" type="button">${t("aiSettings.save")}</button></div>`,
  ]);
}

export function bindSummarySection(root) {
  const button = root.querySelector("#sum-save");
  button?.addEventListener("click", () => {
    const retentionDays = Number(root.querySelector("#sum-retention").value);
    const everyMinutes = Number(root.querySelector("#sum-every").value);
    const parallel = Number(root.querySelector("#sum-parallel").value);
    const timeoutSeconds = Number(root.querySelector("#sum-timeout").value);
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 30 || timeoutSeconds > 7200) return showToast(t("aiSettings.timeoutInvalid"), "err");
    if (!Number.isInteger(retentionDays) || retentionDays < 0) return showToast(t("aiSettings.retentionInvalid"), "err");
    if (!Number.isInteger(everyMinutes) || everyMinutes < 0) return showToast(t("aiSettings.everyInvalid"), "err");
    if (!Number.isInteger(parallel) || parallel < 1 || parallel > 6) return showToast(t("aiSettings.parallelInvalid"), "err");
    void withBusy(button, () =>
      runAction("/api/settings", {
        body: JSON.stringify({ ai: { summarize: { enabled: root.querySelector("#sum-enabled").checked, onStart: root.querySelector("#sum-onstart").checked, everyMinutes, parallel, retentionDays, timeoutSeconds } } }),
        successMessage: t("aiSettings.saved"),
      }),
    );
  });
}
