// What changed in the app: the list is bundled with the program (whats-new.json), so it works offline and matches the installed version.

import { closeModal, esc, openModal } from "../core.js";
import { LANG, t } from "../i18n.js";
import { icon } from "../icons.js";

const SEEN_KEY = "gbrain-dock-seen-version";
const KIND_PILL = { new: "pill-info", improved: "pill-ok", fixed: "pill-warn" };

const installedVersion = () => document.querySelector('meta[name="gbrain-dock-version"]')?.getAttribute("content") ?? "";
const compareVersions = (a, b) => a.localeCompare(b, undefined, { numeric: true });

/** The releases up to the installed version, newest first; null when the file is missing or invalid. */
async function loadReleases() {
  try {
    const releases = await (await fetch("/whats-new.json")).json();
    const installed = installedVersion();
    return releases.filter((release) => compareVersions(release.version, installed) <= 0 && release.entries.length).sort((a, b) => compareVersions(b.version, a.version));
  } catch {
    // Shown as one line in the panel; the rest of the page does not depend on this file.
    return null;
  }
}

function releaseHtml(release) {
  const rows = release.entries.map(
    (entry) => `<li class="row" style="align-items:baseline;flex-wrap:nowrap;margin-top:6px;"><span class="pill ${KIND_PILL[entry.kind] ?? "pill-info"}">${esc(t(`whatsNew.${entry.kind}`))}</span><span>${esc(entry.text[LANG] ?? entry.text.en)}</span></li>`,
  );
  return `<div style="margin-bottom:14px;"><strong class="mono">v${esc(release.version)}</strong> <span class="muted">${esc(release.date)}</span><ul style="list-style:none;padding:0;margin:0;">${rows.join("")}</ul></div>`;
}

export async function openWhatsNew() {
  const releases = await loadReleases();
  const line = releases === null ? t("whatsNew.loadFailed") : t("whatsNew.empty");
  openModal({
    title: t("whatsNew.title"),
    bodyHtml: releases?.length ? releases.map(releaseHtml).join("") : `<p class="muted">${esc(line)}</p>`,
    footerButtons: [{ label: t("whatsNew.close"), cls: "btn-primary", onClick: closeModal }],
  });
}

/** The card shown once after an update that has something to tell; a first install only records the version. */
export async function mountWhatsNewCard(container) {
  const installed = installedVersion();
  const seen = localStorage.getItem(SEEN_KEY);
  const isUpdated = seen !== null && compareVersions(installed, seen) > 0;
  localStorage.setItem(SEEN_KEY, installed);
  if (!container || !isUpdated) return;
  // A release may ship without an entry: no card when nothing new since the last seen version
  const releases = await loadReleases();
  if (!releases?.some((release) => compareVersions(release.version, seen) > 0)) return;
  container.innerHTML = `
    <div class="card between">
      <span>${icon("statusOk")} ${esc(t("whatsNew.updatedTo", { version: installed }))}</span>
      <div class="row">
        <button class="btn btn-sm btn-primary" type="button" data-whats-new="open">${esc(t("whatsNew.title"))}</button>
        <button class="btn btn-sm" type="button" data-whats-new="close">${esc(t("whatsNew.close"))}</button>
      </div>
    </div>`;
  container.querySelector('[data-whats-new="open"]').addEventListener("click", () => void openWhatsNew());
  container.querySelector('[data-whats-new="close"]').addEventListener("click", () => (container.innerHTML = ""));
}
