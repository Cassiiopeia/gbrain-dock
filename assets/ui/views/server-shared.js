// Pieces the server view's sections share: the admin POST, confirm and form dialogs, a value shown once, store choices.

import { apiFetch, closeModal, copyText, esc, openModal, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

export const PERSONAL_STORE = "personal";
export const NO_DATA = "-";

export const post = (path, body) => apiFetch(`/api/admin/${path}`, { method: "POST", body: JSON.stringify(body) });

export const storeName = (id) => (id === PERSONAL_STORE ? t("server.personalStore") : id);

export const selectHtml = (id, label, options, selected) =>
  `<div class="field"><label for="${id}">${label}</label><select class="select" id="${id}">${options.map(([value, text]) => `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></div>`;

export const inputHtml = (id, label, { value = "", maxlength = 100, type = "text", help = "" } = {}) =>
  `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" type="${type}" value="${esc(value)}" maxlength="${maxlength}" autocomplete="off">${help ? `<p class="muted">${help}</p>` : ""}</div>`;

export const storeSelectHtml = (id, teams, selected) => selectHtml(id, t("server.store"), [PERSONAL_STORE, ...teams.map((team) => team.project)].map((store) => [store, storeName(store)]), selected);

export const scopeSelectHtml = (id, selected) => selectHtml(id, t("server.permission"), [["read_write", t("server.readWrite")], ["read", t("server.readOnly")]], selected);

export const fieldValue = (id) => document.getElementById(id).value.trim();

/** Asks before an action that takes something away; `run` reports its own failure by throwing. */
export function confirmAction({ title, text, label, run }) {
  openModal({
    title,
    bodyHtml: `<p>${esc(text)}</p>`,
    footerButtons: [
      { label: t("server.cancel"), onClick: closeModal },
      {
        label,
        cls: "btn-danger",
        onClick: () => {
          closeModal();
          Promise.resolve(run()).catch((error) => showToast(error.message, "err"));
        },
      },
    ],
  });
}

/** A dialog with fields: a refusal stays in the dialog with what was typed; `submit` closes or replaces it on success. */
export function formModal({ title, bodyHtml, submitLabel, submit }) {
  openModal({
    title,
    bodyHtml: `${bodyHtml}<p class="muted" id="server-form-error" role="alert"></p>`,
    footerButtons: [
      { label: t("server.cancel"), onClick: closeModal },
      {
        label: submitLabel,
        cls: "btn-primary",
        onClick: (event) =>
          void withBusy(event.currentTarget, async () => {
            try {
              await submit();
            } catch (error) {
              document.getElementById("server-form-error").textContent = error.message;
            }
          }),
      },
    ],
  });
}

/** Values that may not be readable again, with a copy button for the first. `hideAfterSeconds` closes the dialog by itself. */
export function showSecret({ title, note, fields, copyLabel, hideAfterSeconds = null }) {
  const body = fields.map(([label, value]) => `<div class="field"><label>${label}</label><input class="input mono" readonly value="${esc(value)}"></div>`).join("");
  openModal({
    title,
    bodyHtml: `<p>${esc(note)}</p>${body}`,
    footerButtons: [
      { label: copyLabel, onClick: () => void copyText(fields[0][1]).then(() => showToast(t("server.copied")), (error) => showToast(error.message, "err")) },
      { label: t("server.close"), cls: "btn-primary", onClick: closeModal },
    ],
  });
  if (!hideAfterSeconds) return;
  const shown = document.querySelector("#modal-body input");
  setTimeout(() => shown.isConnected && closeModal(), hideAfterSeconds * 1000);
}

/** A new key says it is shown only now; a key shown again says when its dialog closes. */
export const showKey = (key) =>
  showSecret({ title: t(key.hideAfterSeconds ? "server.key" : "server.keyReady"), note: key.hideAfterSeconds ? t("server.keyAgain", { seconds: key.hideAfterSeconds }) : t("server.keyOnce"), fields: [[t("server.key"), key.secret], [t("server.address"), key.mcpUrl]], copyLabel: t("server.copyKey"), hideAfterSeconds: key.hideAfterSeconds });
