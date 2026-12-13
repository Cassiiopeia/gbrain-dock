// Who may read and write what in a team brain managed from this PC: one row per access key, one column per project.
// gbrain cannot change a key's permissions, so saving a row issues a new key and ends the old one.

import { apiFetch, closeModal, copyText, esc, fmtTime, openModal, showToast, withBusy } from "../core.js";
import { skelCard } from "../loader.js";
import { t } from "../i18n.js";

/** The last answer of the brain that is shown, used by the row buttons and dialogs. */
let shown = { id: null, name: "", access: null, error: "" };
let host = null;

const reads = (key, project) => key.projects === "default" || key.projects.includes(project);

function cellHtml(key, project) {
  if (key.write === project) return `<span class="pill pill-ok">${t("brains.write")}</span>`;
  return reads(key, project) ? `<span class="pill pill-info">${t("brains.read")}</span>` : `<span class="muted">–</span>`;
}

function tableHtml(access) {
  const head = access.projects.map((project) => `<th scope="col">${esc(project.name)}</th>`).join("");
  const rows = access.keys
    .map(
      (key) => `
      <tr>
        <th scope="row"><span class="key-name">${esc(key.name)}</span><span class="muted key-used">${key.lastUsedAt ? esc(t("brains.lastUsed", { time: fmtTime(key.lastUsedAt) })) : t("brains.neverUsed")}</span></th>
        ${access.projects.map((project) => `<td>${cellHtml(key, project.id)}</td>`).join("")}
        <td class="key-actions"><button class="btn btn-xs" type="button" data-edit="${esc(key.id)}">${t("brains.edit")}</button> <button class="btn btn-xs btn-danger" type="button" data-revoke="${esc(key.id)}">${t("brains.revoke")}</button></td>
      </tr>`,
    )
    .join("");
  return `<div class="key-scroll"><table class="key-table"><thead><tr><th scope="col">${t("brains.person")}</th>${head}<th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function paint() {
  const { name, access, error } = shown;
  const body = error ? `<p class="card card-error">${esc(error)}</p>` : access ? tableHtml(access) : skelCard(3);
  host.innerHTML = `
    <div class="card key-panel">
      <div class="card-header"><h3 class="card-title">${esc(t("brains.keysOf", { name }))}</h3><button class="btn btn-sm btn-primary" type="button" data-issue ${access ? "" : "disabled"}>${t("brains.issue")}</button></div>
      <p class="muted">${t("brains.keysHint")}</p>
      ${body}
    </div>`;
}

/** The panel under the cards for brain `id`, or nothing when `id` is null. The list is read again each time. */
export async function paintKeys(root, id, name) {
  host = root;
  if (!id) {
    shown = { id: null, name: "", access: null, error: "" };
    root.innerHTML = "";
    return;
  }
  // The same brain keeps its table while it is read again.
  shown = { id, name, access: shown.id === id ? shown.access : null, error: "" };
  paint();
  let access = null;
  let failure = "";
  try {
    access = await apiFetch(`/api/brains/access?${new URLSearchParams({ id })}`);
  } catch (error) {
    failure = error.message;
  }
  if (shown.id !== id || !root.isConnected) return;
  shown = { id, name, access, error: failure };
  paint();
}

const reload = () => paintKeys(host, shown.id, shown.name);

function shownOnce(key) {
  openModal({
    title: t("brains.keyReady"),
    bodyHtml: `<p>${t("brains.keyOnce")}</p><input class="input mono wide" readonly value="${esc(key)}">`,
    footerButtons: [
      {
        label: t("brains.copy"),
        cls: "btn-primary",
        onClick: () => void copyText(key).then(() => showToast(t("brains.copied")), (error) => showToast(error.message, "err")),
      },
      { label: t("brains.close"), onClick: closeModal },
    ],
  });
}

function permissionDialog(key) {
  const { id, access } = shown;
  const readBoxes = access.projects.map((project) => `<label class="chip-check"><input type="checkbox" name="key-read" value="${esc(project.id)}" ${key && reads(key, project.id) ? "checked" : ""}>${esc(project.name)}</label>`).join("");
  const writeOptions = [`<option value="">${t("brains.noWrite")}</option>`, ...access.projects.map((project) => `<option value="${esc(project.id)}" ${key?.write === project.id ? "selected" : ""}>${esc(project.name)}</option>`)].join("");
  openModal({
    title: key ? t("brains.editTitle", { name: key.name }) : t("brains.issue"),
    bodyHtml: `
      ${key ? `<p class="muted">${t("brains.editWarning")}</p>` : `<div class="field"><label for="key-name">${t("brains.person")}</label><input id="key-name" class="input" autocomplete="off"></div>`}
      <div class="field"><span class="set-label">${t("brains.canRead")}</span><div class="chip-row">${readBoxes}</div></div>
      <div class="field"><label for="key-write">${t("brains.canWrite")}</label><select id="key-write" class="select">${writeOptions}</select></div>
      <p class="muted" id="key-error" role="alert"></p>`,
    footerButtons: [
      { label: t("brains.cancel"), onClick: closeModal },
      {
        label: key ? t("brains.saveNewKey") : t("brains.issue"),
        cls: "btn-primary",
        onClick: (event) =>
          withBusy(event.target, async () => {
            const body = {
              id,
              replace: key?.id,
              name: key ? key.name : document.getElementById("key-name").value.trim(),
              read: [...document.querySelectorAll('input[name="key-read"]:checked')].map((box) => box.value),
              write: document.getElementById("key-write").value || null,
            };
            let issued;
            try {
              issued = await apiFetch("/api/brains/keys", { method: "POST", body: JSON.stringify(body) });
            } catch (error) {
              // The dialog stays open with what was chosen; the reason is shown in it.
              document.getElementById("key-error").textContent = error.message;
              return;
            }
            closeModal();
            shownOnce(issued.key);
            await reload();
          }),
      },
    ],
  });
}

function revokeDialog(key) {
  const { id } = shown;
  openModal({
    title: t("brains.revoke"),
    bodyHtml: `<p>${esc(t("brains.revokeBody", { name: key.name }))}</p>`,
    footerButtons: [
      { label: t("brains.cancel"), onClick: closeModal },
      {
        label: t("brains.revoke"),
        cls: "btn-danger",
        onClick: (event) =>
          withBusy(event.target, async () => {
            try {
              await apiFetch("/api/brains/keys/revoke", { method: "POST", body: JSON.stringify({ id, keyId: key.id }) });
              showToast(t("brains.revoked"));
            } catch (error) {
              // No caller to report to: the toast is the user-visible failure.
              showToast(error.message, "err");
            }
            closeModal();
            await reload();
          }),
      },
    ],
  });
}

export function bindKeys(root) {
  root.addEventListener("click", (event) => {
    const { access } = shown;
    if (!access) return;
    const find = (keyId) => access.keys.find((key) => key.id === keyId);
    if (event.target.closest("[data-issue]")) return permissionDialog(null);
    const edit = event.target.closest("[data-edit]");
    if (edit) return permissionDialog(find(edit.dataset.edit));
    const revoke = event.target.closest("[data-revoke]");
    if (revoke) revokeDialog(find(revoke.dataset.revoke));
  });
}
