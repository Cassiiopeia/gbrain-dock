// Settings > New features: a switch per feature that can be tried.
import { showToast } from "../core.js";
import { t } from "../i18n.js";
import { knownFeatures, loadTrialFeatures, saveFeature } from "../features.js";
import { SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml, toggleHtml } from "./set-rows.js";

function html() {
  const rows = knownFeatures().map((feature) => {
    const title = t(`features.${feature.id}.title`);
    return rowHtml({ icon: SETTING_ICONS.feature, label: title, help: t(`features.${feature.id}.line`), control: toggleHtml(`feature-${feature.id}`, feature.isEnabled, title) });
  });
  return rows.length ? sectionHtml({ title: t("features.settingsTitle") }, rows) : "";
}

export async function mountFeatureSettings(holder) {
  await loadTrialFeatures();
  holder.innerHTML = html();
  holder.addEventListener("change", async (event) => {
    const input = event.target.closest('input[id^="feature-"]');
    if (!input) return;
    try {
      await saveFeature(input.id.slice("feature-".length), input.checked);
    } catch (error) {
      input.checked = !input.checked;
      showToast(error.message, "err");
    }
  });
}
