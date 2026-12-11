// The modal that shows one worklog page (opened from the worklog table, the recent captures and the run result).

import { apiFetch, closeModal, esc, openModal, showToast } from "../core.js";
import { t } from "../i18n.js";

export async function openWorklogModal(date, id) {
  try {
    const page = await apiFetch(`/api/worklogs/page?date=${encodeURIComponent(date)}&id=${encodeURIComponent(id)}`);
    openModal({
      title: t("worklogModal.title", { date: page.date }),
      bodyHtml: `<pre class="mono" style="white-space:pre-wrap;">${esc(page.markdown)}</pre>`,
      footerButtons: [{ label: t("worklogModal.close"), cls: "btn-primary", onClick: closeModal }],
    });
  } catch (error) {
    // Click handler: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}
