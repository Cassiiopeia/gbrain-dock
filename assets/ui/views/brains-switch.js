// Sidebar quick switch: with a team brain connected, one click limits the search to one brain (or all of them).

import { apiFetch, esc, navigateTo, renderCurrentView } from "../core.js";
import { t } from "../i18n.js";
import { LOCAL_BRAIN, searchOnly } from "./brains.js";

export async function paintBrainSwitch() {
  const host = document.getElementById("brain-switch");
  let brains = [];
  let isJoinOnly = false;
  try {
    const found = await apiFetch("/api/brains");
    isJoinOnly = found.isJoinOnly === true;
    brains = found.brains.filter((brain) => brain.enabled);
  } catch {
    // A shortcut only: the brains screen reports a failing list itself.
  }
  const current = host.querySelector("select")?.value ?? "";
  host.classList.toggle("hidden", !brains.length);
  if (!brains.length) {
    host.innerHTML = "";
    return;
  }
  const options = [["", t("brains.all")], ...(isJoinOnly ? [] : [[LOCAL_BRAIN, t("brains.thisPc")]]), ...brains.map((brain) => [brain.id, brain.name])];
  host.innerHTML = `<label class="brain-switch-label" for="brain-scope">${t("brains.searchIn")}</label><select id="brain-scope" class="select">${options.map(([id, name]) => `<option value="${esc(id)}" ${id === current ? "selected" : ""}>${esc(name)}</option>`).join("")}</select>`;
  host.querySelector("select").addEventListener("change", async (event) => {
    searchOnly(event.target.value || null, options.slice(1).map(([id]) => id));
    if (location.hash === "#brains") await renderCurrentView();
    else await navigateTo("brains");
    document.getElementById("brain-q")?.focus();
  });
}
