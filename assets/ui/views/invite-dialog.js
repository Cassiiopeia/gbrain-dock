// "Invite a teammate" on a team store managed from this PC: makes one invite file (name, address and a new key). The
// file is handed over by the manager; a file that was not sent can be discarded, which ends its key.

import { apiFetch, closeModal, copyText, esc, openModal, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

const post = (path, body) => apiFetch(path, { method: "POST", body: JSON.stringify(body) });

function save(invite) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([invite.text], { type: "application/json" }));
  link.download = invite.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function readyDialog(brain, invite, onChange) {
  openModal({
    title: t("invite.readyTitle"),
    bodyHtml: `<p class="pill-warn invite-warning" role="alert">${esc(invite.notice)}</p><p class="muted">${t("invite.readyHelp")}</p><p class="mono">${esc(invite.fileName)}</p>`,
    footerButtons: [
      {
        label: t("invite.discard"),
        cls: "btn-danger",
        onClick: (event) =>
          withBusy(event.target, async () => {
            try {
              await post("/api/brains/keys/revoke", { id: brain.id, keyId: invite.keyId });
              showToast(t("invite.discarded"));
            } catch (error) {
              // The key may still work: say so and keep the dialog for another try.
              return showToast(error.message, "err");
            }
            closeModal();
            onChange();
          }),
      },
      { label: t("invite.copy"), onClick: () => void copyText(invite.text).then(() => showToast(t("brains.copied")), (error) => showToast(error.message, "err")) },
      { label: t("invite.save"), cls: "btn-primary", onClick: () => save(invite) },
      { label: t("brains.close"), onClick: closeModal },
    ],
  });
}

/** `onChange` runs after a key was made or ended, so the key list can be read again. */
export async function openInviteDialog(brain, onChange) {
  let projects = [];
  try {
    projects = (await apiFetch(`/api/brains/access?${new URLSearchParams({ id: brain.id })}`)).projects;
  } catch (error) {
    // Without the project list the server cannot issue a key either.
    return showToast(error.message, "err");
  }
  const boxes = projects.map((project) => `<label class="chip-check"><input type="checkbox" name="invite-read" value="${esc(project.id)}" checked>${esc(project.name)}</label>`).join("");
  const writes = [`<option value="">${t("brains.noWrite")}</option>`, ...projects.map((project) => `<option value="${esc(project.id)}">${esc(project.name)}</option>`)].join("");
  openModal({
    title: t("invite.title", { name: brain.name }),
    bodyHtml: `
      <p>${t("invite.about")}</p>
      <p class="pill-warn invite-warning">${t("invite.warning")}</p>
      <div class="field"><label for="invite-person">${t("invite.person")}</label><input id="invite-person" class="input" autocomplete="off"></div>
      <details class="guide-more"><summary>${t("guide.advanced")}</summary><div>
        <div class="field"><span class="set-label">${t("brains.canRead")}</span><div class="chip-row">${boxes}</div></div>
        <div class="field"><label for="invite-write">${t("brains.canWrite")}</label><select id="invite-write" class="select">${writes}</select></div>
      </div></details>
      <p class="guide-error" id="invite-error" role="alert"></p>`,
    footerButtons: [
      { label: t("brains.cancel"), onClick: closeModal },
      {
        label: t("invite.make"),
        cls: "btn-primary",
        onClick: (event) =>
          withBusy(event.target, async () => {
            const read = [...document.querySelectorAll('input[name="invite-read"]:checked')].map((box) => box.value);
            // An empty list means "everything" to the engine; choosing nothing must not widen the access.
            if (!read.length) return (note.textContent = t("invite.needRead"));
            let invite;
            try {
              invite = await post("/api/brains/invite", { id: brain.id, person: document.getElementById("invite-person").value.trim(), read, write: document.getElementById("invite-write").value || null });
            } catch (error) {
              note.textContent = error.message;
              return;
            }
            readyDialog(brain, invite, onChange);
            onChange();
          }),
      },
    ],
  });
  const note = document.getElementById("invite-error");
  for (const field of document.querySelectorAll('#invite-person, #invite-write, [name="invite-read"]')) {
    field.addEventListener("input", () => (note.textContent = ""));
  }
}
