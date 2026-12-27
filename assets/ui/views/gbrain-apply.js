// Update now for gbrain: starts the update, and asks first when an AI tool used gbrain a moment ago
// (the engine answers code tool_in_use; the install stops the server for about 1 to 2 minutes), and when the brain is in a
// database other devices may use (code shared_database).
import { apiFetch, closeModal, openModal, renderCurrentView, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

/** Say what the update does to the AI tool, and start only after a yes. */
function askBeforeUpdatingWhileToolInUse(button, choice) {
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
          void startGbrainUpdate(button, { ...choice, isBusyConfirmed: true });
        },
      },
    ],
  });
}

/** Other devices may use the same database: say what the update does to them, and start only after a yes. */
function askBeforeUpdatingSharedDatabase(button, choice) {
  openModal({
    title: t("update.sharedDatabaseTitle"),
    bodyHtml: `<p>${t("update.sharedDatabaseText")}</p><p>${t(choice.isDatabaseBackupSkipped ? "update.sharedDatabaseNoBackup" : "update.sharedDatabaseBackup")}</p>`,
    footerButtons: [
      { label: t("update.busyConfirmCancel"), onClick: closeModal },
      {
        label: t("update.applyBtn"),
        cls: "btn-primary",
        onClick: () => {
          closeModal();
          void startGbrainUpdate(button, { ...choice, isSharedDatabaseConfirmed: true });
        },
      },
    ],
  });
}

/** The database cannot be backed up: say what that means, and update only after a yes. */
export function askBeforeUpdatingWithoutDatabaseBackup(button) {
  openModal({
    title: t("update.noDatabaseBackupTitle"),
    bodyHtml: `<p>${t("update.noDatabaseBackupText")}</p>`,
    footerButtons: [
      { label: t("update.busyConfirmCancel"), onClick: closeModal },
      {
        label: t("update.noDatabaseBackupBtn"),
        cls: "btn-danger",
        onClick: () => {
          closeModal();
          void startGbrainUpdate(button, { isDatabaseBackupSkipped: true });
        },
      },
    ],
  });
}

/** choice: what the person said yes to (isBusyConfirmed, isSharedDatabaseConfirmed, isDatabaseBackupSkipped). */
export function startGbrainUpdate(button, choice = {}) {
  return withBusy(button, async () => {
    try {
      await apiFetch("/api/gbrain/update/apply", { method: "POST", body: JSON.stringify(choice) });
      showToast(t("update.gbrainStarted"));
      await renderCurrentView();
    } catch (error) {
      if (error.code === "shared_database") askBeforeUpdatingSharedDatabase(button, choice);
      else if (error.code === "tool_in_use") askBeforeUpdatingWhileToolInUse(button, choice);
      else showToast(error.message, "err");
    }
  });
}
