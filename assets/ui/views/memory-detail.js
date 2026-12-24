// Detail dialog of the memory screen: shows the body of one item and deletes only that item after confirmation.
// Documents from document folders cannot be deleted through this connection, so the reason is shown instead of a delete button.

import { t } from "../i18n.js";
import { apiFetch, closeModal, esc, navigateTo, openModal, showToast } from "../core.js";

/** Kind names and chip styles. Kinds are told apart by the chip only. */
export const KIND_META = {
  worklog: { label: t("memoryDetail.kindWorklog"), cls: "badge-summary" },
  session: { label: t("memoryDetail.kindSession"), cls: "badge-store" },
  doc: { label: t("memoryDetail.kindDoc"), cls: "badge-index" },
  note: { label: t("memoryDetail.kindNote"), cls: "pill-muted" },
  fact: { label: t("memoryDetail.kindFact"), cls: "pill-ok" },
};

/** One sentence per kind: what happens when it is deleted. */
const CONSEQUENCE = {
  session: t("memoryDetail.consequenceSession"),
  worklog: t("memoryDetail.consequenceWorklog"),
  note: t("memoryDetail.consequenceNote"),
  fact: t("memoryDetail.consequenceFact"),
};

export function kindChipHtml(kind) {
  const meta = KIND_META[kind];
  return `<span class="pill ${meta.cls}">${esc(meta.label)}</span>`;
}

/** Date only, in this PC's time zone (YYYY-MM-DD). */
export function dayText(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("sv-SE");
}

function readOnlyHtml(item) {
  if (item.isKeptAsIs) return `<div class="mem-readonly"><div class="muted">${t("memoryDetail.keptAsIs")}</div></div>`;
  return `<div class="mem-readonly"><strong>${t("memoryDetail.readOnlyTitle")}</strong><div class="muted">${t("memoryDetail.readOnlyText")}</div></div>`;
}

function detailBodyHtml(item, page) {
  const cut = page.truncated ? `<div class="muted">${t("memoryDetail.truncated")}</div>` : "";
  return `
    <div class="mem-detail-meta">${kindChipHtml(item.kind)}<span class="muted">${esc(dayText(item.date))}</span>${item.hint ? `<span class="muted">${esc(item.hint)}</span>` : ""}</div>
    ${item.deletable ? "" : readOnlyHtml(item)}
    ${page.text ? `<pre class="mono mem-text">${esc(page.text)}</pre>` : `<div class="muted">${t("memoryDetail.noBody")}</div>`}${cut}`;
}

function showDetail(item, page, onDeleted) {
  const footer = [{ label: t("memoryDetail.close"), cls: "btn-ghost", onClick: closeModal }];
  if (item.deletable) footer.push({ label: t("memoryDetail.delete"), cls: "btn-danger", onClick: () => confirmDelete(item, page, onDeleted) });
  // The document index belongs to a gbrain that Dock manages
  else if (!item.isKeptAsIs) {
    footer.push({
      label: t("memoryDetail.openDocIndex"),
      cls: "btn-primary",
      onClick: () => {
        closeModal();
        void navigateTo("folders");
      },
    });
  }
  openModal({ title: item.title, bodyHtml: detailBodyHtml(item, page), footerButtons: footer });
}

function confirmDelete(item, page, onDeleted) {
  openModal({
    title: t("memoryDetail.confirmTitle"),
    bodyHtml: `<div><strong>${esc(item.title)}</strong></div><div>${esc(CONSEQUENCE[item.kind])}</div>`,
    footerButtons: [
      { label: t("memoryDetail.cancel"), cls: "btn-ghost", onClick: () => showDetail(item, page, onDeleted) },
      {
        label: t("memoryDetail.delete"),
        cls: "btn-danger",
        onClick: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            await apiFetch("/api/memory/delete", { method: "POST", body: JSON.stringify(item.kind === "fact" ? { factId: item.factId } : { slug: item.slug, sourceId: item.sourceId }) });
            closeModal();
            showToast(t("memoryDetail.deleted"));
            onDeleted(item);
          } catch (error) {
            // On failure keep the dialog open and show the reason so the user can retry or cancel.
            button.disabled = false;
            showToast(error.message, "err");
          }
        },
      },
    ],
  });
}

/** Opens an item and shows its body. A fact already has its text in the list; a page is read from gbrain. */
export async function openMemoryDetail(item, { onDeleted }) {
  try {
    const page = item.kind === "fact" ? { text: item.text ?? "", truncated: false } : await apiFetch(`/api/memory/page?${new URLSearchParams({ slug: item.slug, source: item.sourceId })}`);
    showDetail(item, page, onDeleted);
  } catch (error) {
    // This happens on a click, so the toast is the only failure signal the user sees.
    showToast(error.message, "err");
    if (error.code === "not_found") onDeleted(item);
  }
}
