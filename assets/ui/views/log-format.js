// How a merged-log entry is drawn, shared by the dashboard preview and the log screen. Times are shown in this PC's
// local time (the entry keeps its exact UTC time in the tooltip); the level is a word and a mark, not only a colour.

import { icon } from "../icons.js";
import { esc, productName } from "../core.js";
import { t } from "../i18n.js";

export const SOURCE_LABELS = {
  dock: productName(),
  gbrain: t("logFormat.sourceGbrain"),
  maintenance: t("logFormat.sourceMaintenance"),
  ollama: "Ollama",
  window: t("logFormat.sourceWindow"),
  update: t("logFormat.sourceUpdate"),
};

export const LEVEL_META = {
  ERROR: { label: t("logFormat.levelError"), icon: "statusErr", cls: "log-lvl-error" },
  WARN: { label: t("logFormat.levelWarn"), icon: "statusWarn", cls: "log-lvl-warn" },
  INFO: { label: t("logFormat.levelInfo"), icon: "statusInfo", cls: "log-lvl-info" },
  DEBUG: { label: t("logFormat.levelDebug"), icon: "statusMuted", cls: "log-lvl-debug" },
};

const pad = (value) => String(value).padStart(2, "0");

/** "12-07 13:06:02" in local time; with the year when it is not this year. */
export function fmtLogTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const year = date.getFullYear() === new Date().getFullYear() ? "" : `${date.getFullYear()}-`;
  return `${year}${day} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** One entry. compact: only the first line of the message, for the dashboard preview. */
export function logEntryHtml(entry, { compact = false, keyword = "" } = {}) {
  const meta = LEVEL_META[entry.level] ?? LEVEL_META.INFO;
  const source = SOURCE_LABELS[entry.source] ?? entry.source;
  const tag = !compact && entry.tag && entry.tag !== entry.source ? ` / ${entry.tag}` : "";
  const message = compact ? entry.message.split("\n")[0] : entry.message;
  const more = compact && entry.message.includes("\n") ? " …" : "";
  return `
    <div class="log-entry ${meta.cls}-row">
      <time class="log-ts" datetime="${esc(entry.ts)}" title="${esc(entry.ts)} (UTC)">${esc(fmtLogTime(entry.ts))}</time>
      <span class="log-badge ${meta.cls}" title="${esc(meta.label)}"><span aria-hidden="true">${icon(meta.icon, { size: "small" })}</span> ${esc(meta.label)}</span>
      <span class="log-src" title="${esc(entry.source)}${entry.tag && entry.tag !== entry.source ? ` / ${esc(entry.tag)}` : ""}">${esc(source)}${esc(tag)}</span>
      <span class="log-msg">${highlight(message, keyword)}${more}${entry.isTimeInherited ? ` <span class="muted" title="${esc(t("logFormat.timeInheritedTitle"))}">${esc(t("logFormat.timeEstimated"))}</span>` : ""}</span>
    </div>`;
}

/** Escapes the text and marks each search word in it. */
function highlight(text, keyword) {
  const words = keyword.split(/\s+/).filter(Boolean);
  if (!words.length) return esc(text);
  const pattern = new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text
    .split(pattern)
    .map((part, index) => (index % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part)))
    .join("");
}
