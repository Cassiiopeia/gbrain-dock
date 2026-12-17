// "Download model" for Ollama: starts the pull on the engine and shows its real progress under the model field.

import { apiFetch, showToast } from "../core.js";
import { t } from "../i18n.js";

const POLL_MS = 1000;

const read = () => apiFetch("/api/llm/ollama-pull");

export function bindModelPull(button, readForm) {
  button?.addEventListener("click", async () => {
    const { model, baseUrl } = readForm();
    if (!model) return showToast(t("llm.19"), "err");
    const status = () => document.getElementById("llm-pull-status");
    const show = (text, isFailed = false) => {
      const el = status();
      if (!el) return;
      el.className = isFailed ? "flow-failed-note" : "muted";
      el.textContent = text;
    };
    button.disabled = true;
    try {
      await apiFetch("/api/llm/ollama-pull", { method: "POST", body: JSON.stringify({ model, baseUrl }) });
      show(t("llm.pulling", { model }));
      // Stops when the card is re-rendered or left.
      while (button.isConnected) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        const pull = await read();
        if (!pull) continue;
        // Downloads run one after another: another model's progress is not this one's.
        if (pull.model !== model) {
          show(t("llm.pullWaiting", { model }));
          continue;
        }
        if (pull.phase === "queued") continue;
        if (pull.phase === "failed") return show(t("llm.pullFailed", { error: pull.error ?? "" }), true);
        if (pull.phase === "done") return show(t("llm.pulled", { model }));
        show(`${t("llm.pulling", { model })}${pull.pct === null ? "" : ` ${Math.floor(pull.pct)}%`}`);
      }
    } catch (error) {
      show(t("llm.pullFailed", { error: error.message }), true);
    } finally {
      button.disabled = false;
    }
  });
}
