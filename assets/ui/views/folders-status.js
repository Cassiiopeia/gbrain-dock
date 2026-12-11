// Status section of the document index screen: registered folders, indexed documents, pending, errors and last index as numbers.

import { LOCALE, t } from "../i18n.js";
import { esc, fmtTime } from "../core.js";
import { rowHtml, sectionHtml } from "./set-rows.js";

const num = (value) => value.toLocaleString(LOCALE);

/** A plain entry counts as itself; a wildcard entry counts its subfolders. */
export function leavesOf(folder) {
  return folder.wildcard && folder.folders.length ? folder.folders : [folder];
}

export function countStatuses(items) {
  const counts = { all: 0, error: 0, indexing: 0, missing: 0, changed: 0 };
  for (const leaf of items.flatMap(leavesOf)) {
    counts.all += 1;
    if (leaf.status in counts) counts[leaf.status] += 1;
    if (leaf.status === "idle" && leaf.changed === true) counts.changed += 1;
  }
  return counts;
}

function lastIndexedAt(items) {
  const times = items.flatMap(leavesOf).map((leaf) => leaf.lastIndexedAt).filter(Boolean);
  return times.length ? times.reduce((latest, time) => (Date.parse(time) > Date.parse(latest) ? time : latest)) : null;
}

export function statusSectionHtml(items) {
  const title = { title: t("foldersStatus.sectionTitle") };
  if (!items.length) {
    return sectionHtml(title, [rowHtml({ label: t("foldersStatus.noFoldersLabel"), chip: { text: t("foldersStatus.needsCheck"), cls: "pill-warn" }, help: t("foldersStatus.noFoldersHelp") })]);
  }
  const counts = countStatuses(items);
  const docs = items.reduce((sum, item) => sum + (item.docCount ?? 0), 0);
  const last = lastIndexedAt(items);
  const value = (text) => `<span class="set-value">${text}</span>`;
  return sectionHtml(title, [
    rowHtml({ label: t("foldersStatus.registeredFolders"), help: counts.all !== items.length ? t("foldersStatus.includingSubfolders", { count: num(counts.all) }) : "", control: value(num(items.length)) }),
    rowHtml({ label: t("foldersStatus.indexedDocs"), control: value(t("foldersStatus.docCount", { count: num(docs) })) }),
    rowHtml({ label: t("foldersStatus.pendingIndex"), help: t("foldersStatus.pendingIndexHelp"), control: value(num(counts.changed)) }),
    rowHtml({ label: t("foldersStatus.errors"), chip: counts.error ? { text: t("foldersStatus.needsCheck"), cls: "pill-err" } : null, control: value(num(counts.error)) }),
    counts.missing ? rowHtml({ label: t("foldersStatus.folderMissing"), help: t("foldersStatus.folderMissingHelp"), control: value(num(counts.missing)) }) : "",
    rowHtml({ label: t("foldersStatus.lastIndexed"), control: `<span class="mono">${last ? esc(fmtTime(last)) : "-"}</span>` }),
  ].filter(Boolean));
}
