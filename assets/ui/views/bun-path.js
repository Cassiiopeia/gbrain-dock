// macOS, AI tools page: omp/pi start through bun from PATH. Offers the marked ~/.zprofile line (preview first, undoable);
// nothing is shown when bun is found, on other systems, or when neither tool is here.

import { apiFetch, closeModal, esc, openModal, runAction } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";

const BUN_TOOLS = new Set(["omp", "pi"]);

const setShellPath = (isAdded, successMessage) =>
  runAction("/api/shell-path", { body: JSON.stringify({ isAdded }), successMessage, onSuccess: closeModal });

/** What will be written, where, and how it comes back out; the file changes only on the confirm button. */
function openPreview(view) {
  openModal({
    title: t("bunShell.previewTitle"),
    bodyHtml: `
      <div class="muted">${esc(t("bunShell.previewIntro", { file: view.file }))}</div>
      <pre class="code-block">${esc(view.preview)}</pre>
      <div class="muted">${esc(t("bunShell.previewSafety"))}</div>`,
    footerButtons: [
      { label: t("harness.cancel"), cls: "btn-ghost", onClick: closeModal },
      { label: t("bunShell.add"), cls: "btn-primary", onClick: () => setShellPath(true, t("bunShell.addedToast")) },
    ],
  });
}

const cardHtml = (statusIcon, title, body, action = "") => `
  <div class="card">
    <div class="between">
      <div class="row" style="align-items:flex-start;">${icon(statusIcon)}<div>
        <div class="card-title">${esc(title)}</div>
        ${body}
      </div></div>
      ${action}
    </div>
  </div>`;

const button = (cls, label) => `<button class="btn ${cls}" type="button" data-bun-path>${esc(label)}</button>`;

export async function mountBunPath(element, items) {
  const view = await apiFetch("/api/shell-path").catch(() => null);
  if (!element || !view) return;
  const isUsed = items.some((item) => BUN_TOOLS.has(item.target.harness));
  if (view.state === "added") {
    element.innerHTML = cardHtml("statusOk", t("bunShell.addedTitle"), `<div class="muted">${esc(t("bunShell.addedBody", { file: view.file }))}</div>`, button("btn-ghost", t("bunShell.undo")));
    element.querySelector("[data-bun-path]").onclick = () => setShellPath(false, t("bunShell.undoneToast"));
  } else if (isUsed && view.state === "can_add") {
    element.innerHTML = cardHtml("statusWarn", t("bunShell.needTitle"), `<div class="muted">${esc(t("bunShell.needBody"))}</div>`, button("btn-primary", t("bunShell.showPreview")));
    element.querySelector("[data-bun-path]").onclick = () => openPreview(view);
  } else if (isUsed && view.state === "manual") {
    element.innerHTML = cardHtml("statusWarn", t("bunShell.needTitle"), `<div class="muted">${esc(t("bunShell.manualBody"))}</div><pre class="code-block">${esc(view.manual)}</pre>`);
  } else {
    element.innerHTML = "";
  }
}
