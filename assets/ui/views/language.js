// Language picker shared by onboarding and settings: saving config.language reloads the page in the new language.

import { apiFetch, esc, showToast } from "../core.js";
import { LANG, LANGUAGES, t } from "../i18n.js";

export function languagePickerHtml(id = "language-picker") {
  const preference = globalThis.__GBRAIN_DOCK_I18N__?.preference ?? LANG;
  const options = [{ id: "system", name: t("follow.system") }, ...LANGUAGES].map((entry) => `<option value="${esc(entry.id)}" ${entry.id === preference ? "selected" : ""}>${esc(entry.name)}</option>`).join("");
  return `<label class="language-picker" for="${esc(id)}"><span>${t("language.label")}</span>
    <select id="${esc(id)}" class="input" style="width:auto;">${options}</select></label>`;
}

export function bindLanguagePicker(id = "language-picker") {
  const select = document.getElementById(id);
  select?.addEventListener("change", async () => {
    select.disabled = true;
    try {
      await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ language: select.value }) });
      location.reload();
    } catch (error) {
      select.disabled = false;
      select.value = globalThis.__GBRAIN_DOCK_I18N__?.preference ?? LANG;
      showToast(error.message || String(error), "err");
    }
  });
}
