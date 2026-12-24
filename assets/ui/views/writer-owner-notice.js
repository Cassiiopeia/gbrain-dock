// Said wherever a save could look lost: this computer reads the brain, another one writes it.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";
import { note } from "./set-rows.js";

/** null while this computer writes, or when the engine cannot say. */
export const fetchWriterOwner = (signal) => apiFetch("/api/database/writer", { signal }).then((writer) => (writer.isOwnedElsewhere ? writer : null)).catch(() => null);

const waitingText = (writer) => (writer.waitingSaves ? t("database.writer.waiting", { count: writer.waitingSaves }) : "");

/** The row on the database card. */
export const writerOwnerRow = (writer) =>
  note(`<div class="set-label">${esc(t("database.writer.title"))}</div><div class="set-help">${esc(t("database.writer.body"))}</div>${writer.waitingSaves ? `<div class="set-help">${esc(waitingText(writer))}</div>` : ""}`);

/** The dashboard notice; draws nothing while this computer writes. */
export async function mountWriterOwnerNotice(slot, signal) {
  if (!slot) return;
  const writer = await fetchWriterOwner(signal);
  if (!writer || signal?.aborted || !slot.isConnected) return;
  slot.innerHTML = `
    <section class="legacy-notice" role="status">
      <div class="legacy-fold"><div class="legacy-inner">
        <strong class="legacy-title">${esc(t("database.writer.title"))}</strong>
        <p class="legacy-body">${esc(t("database.writer.body"))} ${esc(waitingText(writer))}</p>
      </div></div>
    </section>`;
}
