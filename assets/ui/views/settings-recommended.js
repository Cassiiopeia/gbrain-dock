// Recommended values on top of Settings: what differs from this version's recommendation, applied only on press.

import { apiFetch, closeModal, esc, openModal, renderCurrentView, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

const post = (path, body = {}) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });

/** Stored unit > the unit the settings screen shows (the recall time limit is kept in milliseconds). */
const shown = (key, value) => (key === "recall.timeoutMs" ? value / 1000 : value);
const labelOf = (key) => t(`recommended.key.${key}`);

const rowHtml = (item) => `<tr><td>${esc(labelOf(item.key))}</td><td>${esc(shown(item.key, item.current))}</td><td class="rec-new">${esc(shown(item.key, item.recommended))}</td>
  <td><button class="btn btn-sm" type="button" data-apply="${esc(item.key)}">${t("recommended.apply")}</button></td></tr>`;

function cardHtml(view) {
  const isOffering = view.items.length > 0;
  if (!isOffering && !view.canUndo) return "";
  const title = isOffering ? t("recommended.title", { count: view.items.length }) : t("recommended.applied");
  const names = isOffering ? view.items.map((item) => labelOf(item.key)).join(", ") : "";
  const undo = view.canUndo ? `<button class="btn btn-sm btn-ghost" type="button" data-undo>${t("recommended.undo")}</button>` : "";
  // Without an offer the card only holds the way back; closing it gives that up
  const closing = isOffering ? "" : `<button class="btn btn-sm btn-ghost" type="button" data-forget>${t("recommended.close")}</button>`;
  const offer = isOffering ? `<button class="btn btn-sm btn-ghost" type="button" data-later>${t("recommended.later")}</button><button class="btn btn-sm btn-primary" type="button" data-show>${t("recommended.show")}</button>` : "";
  return `<div class="card rec-card"><div class="rec-text"><b>${esc(title)}</b><small>${esc(names)}</small></div>${undo}${offer}${closing}</div>`;
}

export async function mountRecommended(container) {
  const view = await apiFetch("/api/recommended");
  if (!container.isConnected) return;
  container.innerHTML = cardHtml(view);

  // Every change redraws the whole screen, so the fields below show the new values too
  const change = async (button, path, body, message) => withBusy(button, async () => {
    try {
      await post(path, body);
      closeModal();
      if (message) showToast(message);
      await renderCurrentView();
    } catch (error) {
      showToast(error.message, "err");
    }
  });

  const showDialog = () => {
    openModal({
      title: t("recommended.title", { count: view.items.length }),
      bodyHtml: `<p class="muted">${t("recommended.note")}</p><table class="table rec-table"><thead><tr><th>${t("recommended.item")}</th><th>${t("recommended.now")}</th><th>${t("recommended.value")}</th><th></th></tr></thead><tbody>${view.items.map(rowHtml).join("")}</tbody></table>`,
      footerButtons: [
        { label: t("recommended.close"), onClick: closeModal },
        { label: t("recommended.applyAll"), cls: "btn-primary", onClick: (event) => void change(event.target, "/api/recommended/apply", { keys: view.items.map((item) => item.key) }, t("recommended.applied")) },
      ],
    });
    for (const button of document.querySelectorAll("#modal-backdrop [data-apply]")) {
      button.addEventListener("click", () => void change(button, "/api/recommended/apply", { keys: [button.dataset.apply] }, t("recommended.applied")));
    }
  };

  container.querySelector("[data-show]")?.addEventListener("click", showDialog);
  container.querySelector("[data-later]")?.addEventListener("click", (event) => void change(event.currentTarget, "/api/recommended/dismiss", {}));
  container.querySelector("[data-forget]")?.addEventListener("click", (event) => void change(event.currentTarget, "/api/recommended/forget", {}));
  container.querySelector("[data-undo]")?.addEventListener("click", (event) => void change(event.currentTarget, "/api/recommended/undo", {}, t("recommended.undone")));
}
