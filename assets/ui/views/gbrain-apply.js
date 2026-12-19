// Update now for gbrain: starts the update, and asks first when an AI tool used gbrain a moment ago
// (the engine answers code tool_in_use; the install stops the server for about 1 to 2 minutes).
import { apiFetch, closeModal, openModal, renderCurrentView, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

/** Say what the update does to the AI tool, and start only after a yes. */
function askBeforeUpdatingWhileToolInUse(button) {
  openModal({
    title: t("update.busyConfirmTitle"),
    bodyHtml: `<p>${t("update.busyConfirmText")}</p>`,
    footerButtons: [
      { label: t("update.busyConfirmCancel"), onClick: closeModal },
      {
        label: t("update.applyBtn"),
        cls: "btn-primary",
        onClick: () => {
          closeModal();
          void startGbrainUpdate(button, true);
        },
      },
    ],
  });
}

/** isBusyConfirmed: the person said yes after the engine answered tool_in_use. */
export function startGbrainUpdate(button, isBusyConfirmed = false) {
  return withBusy(button, async () => {
    try {
      await apiFetch("/api/gbrain/update/apply", { method: "POST", body: JSON.stringify(isBusyConfirmed ? { isBusyConfirmed: true } : {}) });
      showToast(t("update.gbrainStarted"));
      await renderCurrentView();
    } catch (error) {
      if (error.code === "tool_in_use") askBeforeUpdatingWhileToolInUse(button);
      else showToast(error.message, "err");
    }
  });
}
