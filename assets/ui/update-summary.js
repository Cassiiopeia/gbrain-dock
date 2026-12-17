// One line at the top of the update screen: what runs now and whether anything is waiting. Pure functions (no DOM)
// so the wording can be tested; update.js feeds them the two cards' data as it arrives.

import { productName } from "./core.js";
import { t } from "./i18n.js";

function gbrainName(build) {
  if (!build) return t("us.notInstalled");
  if (build.version) return build.version;
  return build.commit ? t("us.commit", { id: build.commit.slice(0, 7) }) : t("us.unknown");
}

/**
 * app: the update state of this app (or null while it loads); gbrain: the gbrain update state (or null);
 * gbrainError: why the gbrain card could not load. Returns { text, tone } with tone ok, warn, info or err.
 */
export function buildSummary({ app, gbrain, gbrainError }) {
  if (!app && !gbrain && !gbrainError) return { text: t("us.checking"), tone: "info" };
  const name = productName();
  const parts = [];
  if (app) parts.push(`${name} ${app.currentVersion}`);
  if (gbrain) parts.push(`gbrain ${gbrainName(gbrain.current)}`);
  const head = parts.join(" · ");
  const withHead = (tail) => ({ text: head ? `${head} · ${tail.text}` : tail.text, tone: tail.tone });

  if (app?.updating || gbrain?.inProgress) return withHead({ text: t("us.updating"), tone: "info" });
  if (gbrain?.isRestoreNeeded) return withHead({ text: t("us.restoreNeeded"), tone: "err" });
  const waiting = [];
  if (app?.hasUpdate) waiting.push(`${name} ${app.latestVersion}`);
  if (gbrain?.updateAvailable) waiting.push(`gbrain ${gbrainName(gbrain.latest)}`);
  if (waiting.length > 0) return withHead({ text: t("us.available", { list: waiting.join(", ") }), tone: "warn" });
  if (gbrainError) return withHead({ text: t("us.gbrainUnreadable"), tone: "err" });
  if (app?.error || gbrain?.lastCheckError) return withHead({ text: t("us.checkFailed"), tone: "err" });
  if (!app || !gbrain) return withHead({ text: t("us.checkingShort"), tone: "info" });
  if (!gbrain.current) return withHead({ text: t("us.gbrainMissing"), tone: "warn" });
  if (app.latestVersion === "-" && !app.lastCheckedAt) return withHead({ text: t("us.notChecked"), tone: "info" });
  return withHead({ text: t("us.upToDate"), tone: "ok" });
}

/**
 * The "next check" line of a card: how often, when it last looked and when it looks next.
 * `auto` is the card's own automatic-update setting; `format` turns an ISO time into text.
 */
export function scheduleText({ intervalHours, lastCheckAt, nextCheckAt, auto }, format, now = Date.now()) {
  if (!intervalHours) return "";
  const every = intervalHours >= 1 ? t("us.hours", { n: Number(intervalHours.toFixed(2)) }) : t("us.minutes", { n: Math.max(1, Math.round(intervalHours * 60)) });
  const last = lastCheckAt ? format(lastCheckAt) : t("us.never");
  let next;
  if (!nextCheckAt) next = auto ? t("us.afterStart") : "-";
  else if (Date.parse(nextCheckAt) <= now) next = t("us.soon");
  else next = format(nextCheckAt);
  return t("us.schedule", { every, last, next });
}
