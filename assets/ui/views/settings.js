import { bindMotionPicker } from "./motion-picker.js";
import { mountFeatureSettings } from "./feature-settings.js";
import { chooseTheme, apiFetch, esc, navigateTo, productName, runAction, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { skelCard, skelTable, slot } from "../loader.js";
import { bindLlmCard, llmCardHtml } from "./llm.js";
import { customSetupSectionHtml, applyCustomSetupLocks } from "./custom-setup-lock.js";
import { bindLanguagePicker, languagePickerHtml } from "./language.js";
import { bindBackupSection } from "./settings-backup.js";
import { bindImportUndoSection } from "./settings-import-undo.js";
import { mountRecommended } from "./settings-recommended.js";
import { bindDatabaseSection } from "./settings-database.js";
import { bindNetworkSection, networkSectionHtml } from "./settings-network.js";
import { bindSummarySection, summarySectionHtml } from "./settings-summary.js";
import { bindScheduleSection, bindStoreSection, scheduleSectionHtml, storeSectionHtml } from "./settings-sections.js";
import { bindRecallSection, recallSectionHtml } from "./settings-recall.js";
import { bindUninstallSection, uninstallSectionHtml } from "./settings-uninstall.js";
import { bindResetSection, resetSectionHtml } from "./settings-reset.js";
import { icon, SETTING_ICONS } from "../icons.js";
import { rowHtml, sectionHtml, toggleHtml } from "./set-rows.js";
import { mountEmbeddingSection } from "./settings-embedding.js";

/** General: ports and autostart, saved in one go. Locations are shown by the storage table below. */
function settingsFormHtml(settings) {
  return `
    <form id="settings-form">
      ${sectionHtml({ title: t("settings.generalTitle"), about: t("settings.generalAbout"), id: "set-sec-general" }, [
        rowHtml({ icon: SETTING_ICONS.port, label: t("settings.gbrainPortLabel"), forId: "set-port", control: `<input id="set-port" class="input num" type="number" min="1024" max="65535" value="${esc(settings.port)}">` }),
        rowHtml({ icon: SETTING_ICONS.appWindow, label: t("settings.uiPortLabel"), help: t("settings.uiPortHelp"), forId: "set-ui-port", control: `<input id="set-ui-port" class="input num" type="number" min="1024" max="65535" value="${esc(settings.uiPort)}">` }),
        rowHtml({ icon: SETTING_ICONS.runOnStart, label: settings.platform === "darwin" ? t("settings.29") : t("settings.30"), help: t("settings.autostartHelp"), control: toggleHtml("set-autostart", settings.autoStart, t("settings.autostartLabel")) }),
        rowHtml({ icon: SETTING_ICONS.agentGuide, label: t("settings.agentGuide"), help: t("settings.agentGuideHint"), control: toggleHtml("set-agent-guide", settings.agentGuide, t("settings.agentGuide")) }),
        `<div class="set-row set-row-end"><button class="btn btn-primary btn-sm" type="submit">${t("settings.save")}</button></div>`,
      ])}
    </form>`;
}

function bindSettingsForm() {
  const form = document.getElementById("settings-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const portInput = document.getElementById("set-port");
    const uiPortInput = document.getElementById("set-ui-port");
    const port = Number(portInput.value);
    const uiPort = Number(uiPortInput.value);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      showToast(t("settings.gbrainPortInvalid"), "err");
      portInput.focus();
      return;
    }
    if (!Number.isInteger(uiPort) || uiPort < 1024 || uiPort > 65535) {
      showToast(t("settings.uiPortInvalid"), "err");
      uiPortInput.focus();
      return;
    }
    const patch = {
      port,
      uiPort,
      autoStart: document.getElementById("set-autostart").checked,
      agentGuide: document.getElementById("set-agent-guide").checked,
    };
    await withBusy(form.querySelector('button[type="submit"]'), () =>
      runAction("/api/settings", {
        body: JSON.stringify(patch),
        successMessage: (saved) =>
          saved.uiPort !== uiPort || String(uiPort) !== location.port
            ? t("settings.savedUiPortRestart", { port: saved.uiPort })
            : t("settings.saved"),
      }),
    );
  });
}

function sizeText(bytes) {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}


// Icon of each storage location; an unknown id gets the folder
const STORAGE_ICONS = {
  program: SETTING_ICONS.program, data: SETTING_ICONS.folder, backups: SETTING_ICONS.backup, brain: SETTING_ICONS.database,
  docs: SETTING_ICONS.documents, ollama: SETTING_ICONS.ollama, "ollama-models": SETTING_ICONS.ollama,
};

/** Storage: what lives where, how large, plus cleanup of old backups. */
function storageCardHtml(storage) {
  if (!storage) return "";
  const rows = storage.locations
    .map(
      (row) => `
        <tr>
          <td><span class="set-lead"><span class="set-icon">${icon(STORAGE_ICONS[row.id] ?? SETTING_ICONS.folder, { size: "large" })}</span><span>${esc(row.label)}</span></span></td>
          <td class="mono">${esc(row.path)}</td>
          <td class="nowrap">${row.exists ? (row.sizePending ? t("settings.calculating") : sizeText(row.bytes)) : t("settings.none")}</td>
          <td>${row.onUninstall === "removed" ? t("settings.removed") : t("settings.kept")}</td>
          <td><button class="btn btn-sm storage-open" type="button" data-id="${esc(row.id)}" ${row.exists ? "" : "disabled"}>${t("settings.openFolder")}</button></td>
        </tr>`,
    )
    .join("");
  return `
    <section class="set-section" id="set-sec-storage" tabindex="-1">
      <h3 class="set-heading">${t("settings.storageTitle")}<span class="set-about">${t("settings.storageTotal", { size: storage.sizesPending ? t("settings.calculating") : sizeText(storage.totalBytes) })}</span></h3>
      <div class="card set-card-table">
        <div class="between" style="margin-bottom:10px;">
          <div class="muted">${t("settings.storageNote", { product: productName() })}</div>
          <button id="storage-cleanup" class="btn btn-sm" type="button">${t("settings.cleanupBackups")}</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>${t("settings.colWhat")}</th><th>${t("settings.colPath")}</th><th>${t("settings.colSize")}</th><th>${t("settings.colOnUninstall")}</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </section>`;
}

function bindStorageCard(root) {
  for (const button of root.querySelectorAll(".storage-open")) {
    button.addEventListener("click", () =>
      withBusy(button, () => runAction("/api/storage/open", { body: JSON.stringify({ id: button.dataset.id }), successMessage: (data) => t("settings.opened", { path: data.opened }) })),
    );
  }
  const cleanup = root.querySelector("#storage-cleanup");
  cleanup?.addEventListener("click", () =>
    withBusy(cleanup, () =>
      runAction("/api/storage/cleanup", {
        successMessage: (data) => (data.removed ? t("settings.cleanedBackups", { count: data.removed, size: sizeText(data.freedBytes) }) : t("settings.noOldBackups")),
      }),
    ),
  );
}

const STORAGE_POLL_MS = 1500;

function drawStorage(root, storage) {
  root.querySelector("#settings-storage").innerHTML = storageCardHtml(storage);
  bindStorageCard(root);
}

/** Sizes are measured in the background by the engine: ask again until none is pending. */
async function pollStorage(root, ctx, first) {
  let current = first;
  while (current?.sizesPending && ctx.alive) {
    await new Promise((resolve) => setTimeout(resolve, STORAGE_POLL_MS));
    if (!ctx.alive) return;
    try {
      current = await ctx.fetch("/api/storage");
    } catch {
      // The sizes stay pending; the next visit asks again.
      return;
    }
    if (!ctx.alive) return;
    ctx.remember("settings:storage", current);
    drawStorage(root, current);
  }
}

export async function renderSettings(root, ctx) {
  ctx.frame(`
    <div class="sec-group" id="set-nav-custom-setup"><div id="settings-custom-setup"></div></div>
    <div id="settings-recommended"></div>
    <div class="sec-group" id="set-nav-language" data-section>${slot("settings-language", skelCard(1))}</div>
    <div class="sec-group" id="set-nav-guide" data-section><div id="settings-guide">${sectionHtml({ title: t("guide.settingsTitle") }, [rowHtml({ icon: SETTING_ICONS.guide, label: t("guide.settingsLabel"), help: t("guide.settingsHelp"), control: `<button class="btn btn-sm" type="button" data-open-guide>${t("guide.settingsOpen")}</button>` })])}</div></div>
    <div class="sec-group" id="set-nav-features"><div id="settings-features"></div></div>
    <div class="sec-group" id="set-nav-llm" data-section>${slot("settings-llm", skelCard(4))}</div>
    <div class="sec-group" id="set-nav-embedding" data-section>${slot("settings-embedding", skelCard(3))}</div>
    <div class="sec-group" id="set-nav-store" data-section>${slot("settings-store", skelCard(2))}</div>
    <div class="sec-group" id="set-nav-summary" data-section>${slot("settings-summary", skelCard(5))}</div>
    <div class="sec-group" id="set-nav-schedule" data-section>${slot("settings-schedule", skelCard(3))}</div>
    <div class="sec-group" id="set-nav-network" data-section>${slot("settings-network", skelCard(6))}</div>
    <div class="sec-group" id="set-nav-general" data-section>${slot("settings-form", skelCard(3))}</div>
    <div class="sec-group" id="set-nav-database" data-section><div id="settings-database"></div></div>
    <div class="sec-group" id="set-nav-backup" data-section><div id="settings-import-undo"></div><div id="settings-backup"></div></div>
    <div class="sec-group" id="set-nav-storage" data-section>${slot("settings-storage", skelTable(5))}</div>
    <div class="sec-group" id="set-nav-uninstall" data-section><div id="settings-uninstall">${uninstallSectionHtml()}</div></div>
  `);
  bindUninstallSection(root);
  void mountFeatureSettings(root.querySelector("#settings-features"));
  // A card that cannot be read is simply not there
  void mountRecommended(root.querySelector("#settings-recommended")).catch(() => {});
  root.querySelector("[data-open-guide]")?.addEventListener("click", () => void navigateTo("guide"));

  const llmLoaded = ctx.card(root.querySelector("#settings-llm"), {
    key: "settings:llm",
    label: t("settings.llmLabel"),
    load: (signal) => apiFetch("/api/llm", { signal }),
    render: (llm, element) => {
      element.innerHTML = llmCardHtml(llm, t("settings.llmTitle"));
      bindLlmCard();
    },
  });
  const embeddingLoaded = ctx.card(root.querySelector("#settings-embedding"), {
    key: "settings:embedding",
    label: t("embedding.title"),
    load: (signal) => apiFetch("/api/setup/embedding", { signal }),
    render: (view, element) => mountEmbeddingSection(element, view, ctx),
  });
  const captureLoaded = ctx.card(root.querySelector("#settings-store"), {
    key: "settings:capture",
    label: t("settings.sessionStoreLabel"),
    load: (signal) => apiFetch("/api/capture?worklogs=0", { signal }),
    render: (capture, element) => {
      element.innerHTML = storeSectionHtml(capture) + recallSectionHtml(capture);
      bindStoreSection();
      bindRecallSection();
    },
  });
  const settingsLoaded = ctx.card(root.querySelector("#settings-form"), {
    key: "settings:main",
    label: t("settings.settingsLabel"),
    alsoFills: ["language", "summary", "schedule", "network"].map((name) => root.querySelector(`#settings-${name}`)),
    load: (signal) => apiFetch("/api/settings", { signal }),
    render: (settings, element) => {
      root.querySelector("#settings-language").innerHTML = sectionHtml({ title: t("settings.languageTitle") }, [rowHtml({ icon: SETTING_ICONS.language, label: t("language.label"), control: languagePickerHtml().replace(/<span>[^<]*<\/span>/, "") }), rowHtml({
        icon: SETTING_ICONS.theme,
        label: t("follow.theme"),
        control: `<select class="input" id="theme-mode">${["system","light","dark"].map(mode => `<option value="${mode}">${esc(t("follow." + mode))}</option>`).join("")}</select>`,
      }), rowHtml({
        icon: SETTING_ICONS.motion,
        label: t("motion.label"),
        control: `<select class="input" id="motion-mode"><option value="system">${esc(t("follow.system"))}</option><option value="reduce">${esc(t("motion.reduce"))}</option></select>`,
      })]);
      bindMotionPicker(root.querySelector("#motion-mode"), settings.motion);
      const picker = root.querySelector("#theme-mode");
      picker.value = localStorage.getItem("gbrain-dock-theme") || "system";
      picker.onchange = () => chooseTheme(picker.value);
      bindLanguagePicker();
      root.querySelector("#settings-summary").innerHTML = summarySectionHtml(settings.ai?.summarize);
      bindSummarySection(root);
      root.querySelector("#settings-schedule").innerHTML = scheduleSectionHtml(settings.schedule);
      bindScheduleSection(root);
      root.querySelector("#settings-network").innerHTML = networkSectionHtml(settings);
      bindNetworkSection(root);
      element.innerHTML = settingsFormHtml(settings) + resetSectionHtml();
      bindSettingsForm();
      bindResetSection(element);
      root.querySelector("#settings-custom-setup").innerHTML = customSetupSectionHtml(settings.customSetup);
      // The row's wording depends on the computer, which only the loaded settings tell
      root.querySelector("#settings-uninstall").innerHTML = uninstallSectionHtml(settings.platform);
      bindUninstallSection(root);
      applyCustomSetupLocks(root, settings.customSetup);
    },
  });
  const storageLoaded = ctx.card(root.querySelector("#settings-storage"), {
    key: "settings:storage",
    label: t("settings.storageLabel"),
    load: (signal) =>
      apiFetch("/api/storage", { signal }).catch((error) => {
        if (error.name === "AbortError") throw error;
        // An engine without the storage route still shows the settings.
        return null;
      }),
    render: (storage, element) => {
      if (storage) drawStorage(root, storage);
      else element.innerHTML = "";
    },
  });
  // A server without the database routes keeps the other settings usable
  void bindDatabaseSection(root.querySelector("#settings-database")).catch(() => {});
  void bindBackupSection(root.querySelector("#settings-backup")).catch(() => {});
  void bindImportUndoSection(root.querySelector("#settings-import-undo")).catch(() => {});
  const [, , , , storage] = await Promise.all([llmLoaded, embeddingLoaded, captureLoaded, settingsLoaded, storageLoaded]);
  void pollStorage(root, ctx, storage);
}
