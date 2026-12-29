// Documents whose file is gone: the list, the confirmation before deleting, and the deleted ones that can be restored.
// Opened from the memory screen; nothing here runs by itself.

import { t, LOCALE } from "../i18n.js";
import { apiFetch, closeModal, esc, openModal, showToast } from "../core.js";

const post = (step, items) => apiFetch(`/api/memory/orphans/${step}`, { method: "POST", body: JSON.stringify(items ? { items } : {}) });
const ids = (docs) => docs.map(({ slug, sourceId }) => ({ slug, sourceId }));
const when = (iso) => new Date(iso).toLocaleString(LOCALE);

const rowsHtml = (docs, note = () => "") => `<ul class="mem-orphans">${docs.map((doc) => `<li><strong>${esc(doc.title)}</strong><div class="muted mono">${esc(doc.path)}</div>${note(doc)}</li>`).join("")}</ul>`;

function listHtml(scan) {
  const parts = [];
  if (!scan.isSupported) parts.push(`<p>${t("orphans.unsupported")}</p>`);
  else if (!scan.items.length) parts.push(`<p>${t("orphans.none")}</p>`);
  else parts.push(`<p>${t("orphans.intro")}</p>${rowsHtml(scan.items)}${scan.isMore ? `<p class="muted">${t("orphans.more")}</p>` : ""}`);
  if (scan.blocked.length) parts.push(`<h4>${t("orphans.blockedTitle")}</h4><p class="muted">${t("orphans.shareAddress")}</p>${rowsHtml(scan.blocked)}`);
  if (scan.removed.length) {
    parts.push(`<h4>${t("orphans.removedTitle")}</h4>${rowsHtml(scan.removed, (doc) => `<div class="muted">${esc(t("orphans.removedAt", { at: when(doc.at), until: when(doc.until) }))}</div>`)}`);
  }
  return parts.join("");
}

function showResult(result, doneKey, onChanged) {
  const failed = result.failures.length ? rowsHtml(result.failures.map((failure) => ({ title: failure.title, path: failure.reason }))) : "";
  openModal({
    title: t("orphans.title"),
    bodyHtml: `<p>${esc(t(doneKey, { count: result.done }))}</p>${failed}${result.isStopped ? `<p>${t("orphans.stopped")}</p>` : ""}`,
    footerButtons: [{ label: t("memoryDetail.close"), cls: "btn-ghost", onClick: closeModal }, { label: t("orphans.again"), cls: "btn-primary", onClick: () => void openOrphans({ onChanged }) }],
  });
  if (result.done) onChanged();
}

async function run(button, step, docs, doneKey, onChanged) {
  button.disabled = true;
  try {
    showResult(await post(step, ids(docs)), doneKey, onChanged);
  } catch (error) {
    // The dialog stays so the user can try again or close it
    button.disabled = false;
    showToast(error.message, "err");
  }
}

function confirmDelete(scan, onChanged) {
  openModal({
    title: t("orphans.confirmTitle", { count: scan.items.length }),
    bodyHtml: `<p>${esc(t("orphans.confirmText", { hours: scan.restoreHours }))}</p>${rowsHtml(scan.items)}`,
    footerButtons: [
      { label: t("memoryDetail.cancel"), cls: "btn-ghost", onClick: () => showList(scan, onChanged) },
      { label: t("memoryDetail.delete"), cls: "btn-danger", onClick: (event) => void run(event.currentTarget, "delete", scan.items, "orphans.deleted", onChanged) },
    ],
  });
}

function showList(scan, onChanged) {
  const footer = [{ label: t("memoryDetail.close"), cls: "btn-ghost", onClick: closeModal }];
  if (scan.removed.length) footer.push({ label: t("orphans.restore", { count: Math.min(scan.removed.length, 50) }), cls: "btn-ghost", onClick: (event) => void run(event.currentTarget, "restore", scan.removed.slice(-50), "orphans.restored", onChanged) });
  if (scan.items.length) footer.push({ label: t("orphans.delete", { count: scan.items.length }), cls: "btn-danger", onClick: () => confirmDelete(scan, onChanged) });
  openModal({ title: t("orphans.title"), bodyHtml: listHtml(scan), footerButtons: footer });
}

/** Looks for documents without a file and shows them. Looking takes a while, so the dialog says so first. */
export async function openOrphans({ onChanged }) {
  openModal({ title: t("orphans.title"), bodyHtml: `<p>${t("orphans.looking")}</p>`, footerButtons: [{ label: t("memoryDetail.close"), cls: "btn-ghost", onClick: closeModal }] });
  try {
    showList(await post("scan"), onChanged);
  } catch (error) {
    closeModal();
    showToast(error.message, "err");
  }
}
