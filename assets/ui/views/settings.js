import { apiFetch, esc, features, runAction, showToast, unavailableNote, withBusy } from "../core.js";
import { bindLlmCard, llmCardHtml } from "./llm.js";
import { t } from "../i18n.js";
import { bindLanguagePicker, languagePickerHtml } from "./language.js";

/** Company network: proxy, CA file, certificate checks, npm registry and the Ollama download source. */
function networkFieldsHtml(network) {
  return `
      <div class="card-title" style="margin:6px 0 10px;">${t("settings.01")}</div>
      <div class="grid-2">
        <div class="field">
          <label for="set-proxy">${t("settings.02")}</label>
          <input id="set-proxy" class="input mono" type="url" value="${esc(network.proxy || "")}" placeholder="${t("settings.03")}">
        </div>
        <div class="field">
          <label for="set-noproxy">${t("settings.04")}</label>
          <input id="set-noproxy" class="input mono" type="text" value="${esc(network.noProxy || "")}" placeholder=".corp.example.com,10.0.0.0">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="set-cafile">${t("settings.05")}</label>
          <input id="set-cafile" class="input mono" type="text" value="${esc(network.caFile || "")}" placeholder="C:\\certs\\company-ca.pem">
        </div>
        <div class="field">
          <label for="set-npm">${t("settings.06")}</label>
          <input id="set-npm" class="input mono" type="url" value="${esc(network.npmRegistry || "")}" placeholder="${t("settings.07")}">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="set-ollama-url">${t("settings.ollamaUrl")}</label>
          <input id="set-ollama-url" class="input mono" type="url" value="${esc(network.ollamaUrl || "")}" placeholder="http://127.0.0.1:11434">
        </div>
        <div class="field">
          <label class="row" style="gap:8px;margin-top:26px;">
            <input id="set-ollama-remote" type="checkbox" ${network.ollamaRemote ? "checked" : ""}>
            <span>${t("settings.ollamaRemote")}</span>
          </label>
          <div class="muted">${t("settings.ollamaRemoteHint")}</div>
        </div>
      </div>
      <div class="field">
        <label for="set-ollama-src">${t("settings.08")}</label>
        <input id="set-ollama-src" class="input mono" type="url" value="${esc(network.ollamaReleaseUrl || "")}">
      </div>
      <div class="between" style="margin:4px 0 12px;">
        <div>
          <div><strong>${t("settings.09")}</strong></div>
          <div class="muted">${t("settings.10")}</div>
        </div>
        <label class="switch">
          <input id="set-verifytls" type="checkbox" ${network.verifyTls ? "checked" : ""}>
        </label>
      </div>`;
}

function settingsFormHtml(settings) {
  return `
    <form id="settings-form" class="card">
      <div class="card-title" style="margin-bottom:14px;">${t("settings.11")}</div>
      <div class="grid-2">
        <div class="field">
          <label for="set-port">${t("settings.12")}</label>
          <input id="set-port" class="input" type="number" min="1024" max="65535" value="${esc(settings.port)}">
        </div>
        <div class="field">
          <label for="set-ui-port">${t("settings.13")}</label>
          <input id="set-ui-port" class="input" type="number" min="1024" max="65535" value="${esc(settings.uiPort)}">
        </div>
      </div>

      <div class="field">
        <label for="set-datadir">${t("settings.14")}</label>
        <input id="set-datadir" class="input mono" type="text" value="${esc(settings.dataDir)}" ${features.dataDirEdit ? "" : "readonly"}>
        ${features.dataDirEdit ? "" : unavailableNote(t("settings.24"))}
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="set-upd-src">${t("settings.15")}</label>
          <input id="set-upd-src" class="input" type="url" value="${esc(settings.updateSource || "")}" placeholder="${t("settings.16")}">
        </div>
        <div class="field">
          <label for="set-upd-tok">${t("settings.17")} ${settings.hasUpdateToken ? t("settings.25") : t("settings.26")}</label>
          <input id="set-upd-tok" class="input" type="password" autocomplete="off" placeholder="${settings.hasUpdateToken ? t("settings.27") : t("settings.28")}">
        </div>
      </div>

      ${networkFieldsHtml(settings.network)}

      <div class="between" style="margin:8px 0 16px;">
        <div>
          <div><strong>${settings.platform === "darwin" ? t("settings.29") : t("settings.30")}</strong></div>
          <div class="muted">${settings.platform === "darwin" ? t("settings.31") : t("settings.32")} ${t("settings.18")}</div>
        </div>
        <label class="switch">
          <input id="set-autostart" type="checkbox" ${settings.autoStart ? "checked" : ""}>
        </label>
      </div>

      <div class="row" style="justify-content:flex-end;">
        <button class="btn btn-primary" type="submit">${t("settings.19")}</button>
      </div>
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
      showToast(t("settings.20"), "err");
      portInput.focus();
      return;
    }
    if (!Number.isInteger(uiPort) || uiPort < 1024 || uiPort > 65535) {
      showToast(t("settings.21"), "err");
      uiPortInput.focus();
      return;
    }
    const tokenInput = document.getElementById("set-upd-tok");
    const patch = {
      port,
      uiPort,
      dataDir: document.getElementById("set-datadir").value,
      updateSource: document.getElementById("set-upd-src").value || null,
      updateToken: tokenInput.value || undefined,
      autoStart: document.getElementById("set-autostart").checked,
      network: {
        proxy: document.getElementById("set-proxy").value,
        noProxy: document.getElementById("set-noproxy").value,
        caFile: document.getElementById("set-cafile").value,
        npmRegistry: document.getElementById("set-npm").value,
        ollamaReleaseUrl: document.getElementById("set-ollama-src").value,
        ollamaUrl: document.getElementById("set-ollama-url").value,
        ollamaRemote: document.getElementById("set-ollama-remote").checked,
        verifyTls: document.getElementById("set-verifytls").checked,
      },
    };
    await withBusy(form.querySelector('button[type="submit"]'), () =>
      runAction("/api/settings", {
        body: JSON.stringify(patch),
        successMessage: (saved) =>
          saved.uiPort !== uiPort || String(uiPort) !== location.port
            ? `${t("settings.22", { uiPort: saved.uiPort })}`
            : t("settings.23"),
        onSuccess: () => {
          tokenInput.value = "";
        },
      }),
    );
  });
}

export async function renderSettings(root) {
  const [settings, llm] = await Promise.all([apiFetch("/api/settings"), apiFetch("/api/llm")]);

  root.innerHTML = `
    <div class="card row" style="justify-content:space-between;align-items:center;">${languagePickerHtml()}</div>
    ${llmCardHtml(llm, t("settings.33"))}
    ${settingsFormHtml(settings)}
  `;

  bindLanguagePicker();
  bindLlmCard();
  bindSettingsForm();
}
