// Settings section: undo the copy of a brain brought over from another folder. Shown only while the record of the copy exists.

import { apiFetch, closeModal, esc, openModal, showToast } from "../core.js";
import { t } from "../i18n.js";
import { SETTING_ICONS } from "../icons.js";
import { TOOL_NAMES } from "./first-setup-tools.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

const toolName = (tool) => TOOL_NAMES[tool] ?? tool;
const path = (value) => `<div class="set-help mono">${esc(value)}</div>`;
const text = (key, values) => `<p>${esc(t(key, values))}</p>`;
const toolList = (tools) => tools.map((entry) => `<p>${esc(toolName(entry.tool))}</p>${path(entry.file)}`).join("");

function showResult(record, undone, after) {
  // The answer names settings files; the record says which tool each belongs to
  const kept = undone.keptTools.map((file) => record.tools.find((entry) => entry.file === file) ?? { tool: file, file });
  const copy = undone.keptCopyFolder ? `${text("importUndo.copyAt")}${path(undone.keptCopyFolder)}` : "";
  openModal({
    title: t(kept.length ? "importUndo.doneWithKeptTitle" : "importUndo.doneTitle"),
    bodyHtml: `${kept.length ? `${text("importUndo.keptTools")}${toolList(kept)}${text("importUndo.keptHow")}${path(record.source)}` : text("importUndo.done")}${copy}`,
    footerButtons: [{ label: t("importUndo.close"), cls: "btn-primary", onClick: () => (closeModal(), void after()) }],
  });
}

function ask(record, after) {
  const tools = record.tools.length ? `${text("importUndo.tools")}${toolList(record.tools)}` : "";
  const undo = async (event) => {
    event.currentTarget.disabled = true;
    try {
      const undone = await apiFetch("/api/first-setup/undo", { method: "POST", body: "{}" });
      showResult(record, undone, after);
    } catch (error) {
      closeModal();
      showToast(error.message, "err");
    }
  };
  openModal({
    title: t("importUndo.confirmTitle"),
    bodyHtml: `${text("importUndo.source")}${path(record.source)}${tools}${text("importUndo.aside")}`,
    footerButtons: [
      { label: t("backup.cancel"), onClick: closeModal },
      { label: t("importUndo.button"), cls: "btn-primary", onClick: undo },
    ],
  });
}

export async function bindImportUndoSection(container) {
  const { record } = await apiFetch("/api/first-setup/undo");
  if (!container.isConnected) return;
  if (!record) {
    container.innerHTML = "";
    return;
  }
  const row = rowHtml({ icon: SETTING_ICONS.folder, label: t("importUndo.label"), help: t("importUndo.help"), extra: path(record.source), control: `<button data-undo-copy class="btn btn-sm" type="button">${esc(t("importUndo.button"))}</button>` });
  container.innerHTML = sectionHtml({ title: t("importUndo.title") }, [row]);
  container.querySelector("[data-undo-copy]").addEventListener("click", () => ask(record, () => bindImportUndoSection(container)));
}
