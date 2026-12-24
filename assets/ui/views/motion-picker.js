// The screen motion row of Settings: saved as config.motion and applied at once.
import { apiFetch, showToast } from "../core.js";
import { applyMotion } from "../motion.js";

export function bindMotionPicker(select, saved) {
  select.value = saved ?? "system";
  select.onchange = async () => {
    select.disabled = true;
    try {
      await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ motion: select.value }) });
      saved = select.value;
      applyMotion(saved);
    } catch (error) {
      select.value = saved;
      showToast(error.message || String(error), "err");
    } finally {
      select.disabled = false;
    }
  };
}
