// LLM card shared by onboarding and settings. OpenAI comes first with a compact flow (key, load models, pick, test);
// every other provider and the custom gateways sit in a collapsed "Other providers" section. The stored key is shown
// masked; the eye button reveals it on demand. A connection test uses the unsaved form values.

import { apiFetch, copyText, esc, renderCurrentView, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { bindModelPull } from "./llm-pull.js";

const EYE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>`;

const EYE_OFF_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

const COPY_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

/** Short help under the form, per provider. */
const PROVIDER_HELP = {
  anthropic: t("llm.02"),
  google: t("llm.03"),
  "openai-compatible": t("llm.04"),
  "google-compatible": t("llm.05"),
  ollama: t("llm.06"),
  "claude-cli": t("llm.07"),
};

/** Providers whose public API lists models for a key. */
const LISTS_MODELS = new Set(["anthropic", "google", "openai-compatible", "google-compatible", "ollama"]);

let state = null;

function providerOf(id) {
  return state?.providers.find((provider) => provider.id === id) ?? null;
}

/** True when the "Other providers" section is the active choice. */
const otherActive = () => Boolean(document.getElementById("llm-other")?.open && document.getElementById("llm-provider")?.value);

function storedKeyHtml(prefix) {
  const masked = state.apiKeyMasked || t("llm.34");
  return `<div class="field"><label>${t("llm.35")}</label><div class="row apikey-view">
        <code id="${prefix}key-value" class="input mono apikey-value" data-masked="${esc(masked)}">${esc(masked)}</code>
        <button id="${prefix}key-reveal" class="btn btn-sm btn-icon" type="button" aria-pressed="false" aria-label="${t("llm.36")}" title="${t("llm.36")}">${EYE_ICON}</button>
        <button id="${prefix}key-copy" class="btn btn-sm" type="button" title="${t("llm.37")}">${COPY_ICON}${t("llm.38")}</button>
      </div></div>`;
}

function keyInputHtml(prefix, keyStored) {
  return `<div class="field">
        <label for="${prefix}key-input">${keyStored ? t("llm.39") : t("llm.apiKey")}</label>
        <div class="row" style="flex-wrap:nowrap;">
          <input id="${prefix}key-input" class="input mono" style="flex:1;" type="password" autocomplete="off" placeholder="${keyStored ? t("llm.40") : "sk-..."}">
          <button id="${prefix}key-toggle" class="btn btn-sm btn-icon" type="button" aria-pressed="false" aria-label="${t("llm.41")}" title="${t("llm.41")}">${EYE_ICON}</button>
        </div>
      </div>`;
}

/** OpenAI: key, Load models, model select (the suggested one preselected). */
function openAiPanelHtml(showStored) {
  const info = providerOf("openai");
  const current = state.provider === "openai" && state.model ? state.model : info.exampleModel;
  const keyStored = state.hasApiKey && showStored;
  return `
    <div class="llm-openai">
      ${keyStored ? storedKeyHtml("llm-oa-") : ""}
      ${keyInputHtml("llm-oa-", keyStored)}
      <div class="field">
        <label for="llm-oa-model">${t("llm.09")}</label>
        <div class="row" style="flex-wrap:nowrap;">
          <select id="llm-oa-model" class="select mono" style="flex:1;"><option value="${esc(current)}" selected>${esc(current)}</option></select>
          <button id="llm-oa-load" class="btn btn-sm" type="button">${t("llm.loadModels")}</button>
        </div>
      </div>
    </div>`;
}

/** Fields of one provider in the "Other providers" section. */
function otherFieldsHtml(providerId) {
  const info = providerOf(providerId);
  if (!info) return `<div class="muted">${t("llm.08")}</div>`;
  const same = state.provider === providerId;
  const isClaude = providerId === "claude-cli";
  const isOllama = providerId === "ollama";
  const keyStored = state.hasApiKey && info.needsKey && state.provider !== "openai";
  return `
    <div class="muted" style="margin-bottom:12px;">${esc(PROVIDER_HELP[providerId] ?? "")}</div>
    <div class="grid-2">
      ${
        isClaude
          ? `<div class="field"><label for="llm-claude-bin">${t("llm.29")}</label>
        <input id="llm-claude-bin" class="input mono" type="text" value="${esc(state.claudeBin ?? "")}" placeholder="${t("llm.30")}"></div>`
          : `<div class="field"><label for="llm-base-url">${isOllama ? t("llm.31") : info.needsBaseUrl ? t("llm.32") : t("llm.33")}</label>
        <input id="llm-base-url" class="input mono" type="url" value="${esc(same ? state.baseUrl : "")}" placeholder="${esc(isOllama ? state.network.ollamaUrl : info.defaultBaseUrl ?? "")}"></div>`
      }
      <div class="field">
        <label for="llm-model">${t("llm.09")}</label>
        <div class="row" style="flex-wrap:nowrap;">
          <input id="llm-model" class="input mono" style="flex:1;" type="text" list="llm-model-list" value="${esc(same ? state.model : "")}" placeholder="${esc(info.exampleModel)}">
          ${LISTS_MODELS.has(providerId) ? `<button id="llm-load" class="btn btn-sm" type="button">${t("llm.loadModels")}</button>` : ""}
          ${isOllama ? `<button id="llm-pull" class="btn btn-sm" type="button">${t("llm.pullModel")}</button>` : ""}
        </div>
        <datalist id="llm-model-list"></datalist>
        ${isOllama ? `<div id="llm-pull-target" class="muted">${t("llm.pullTarget", { url: esc((same && state.baseUrl) || state.network.ollamaUrl) })}</div><div id="llm-pull-status" class="muted" role="status"></div>` : ""}
      </div>
    </div>
    ${info.needsKey ? `${keyStored ? storedKeyHtml("llm-") : ""}${keyInputHtml("llm-", keyStored)}` : `<div class="muted" style="margin-bottom:12px;">${t("llm.42")}</div>`}`;
}

/** The card; `title` and the save label differ between onboarding and settings. */
export function llmCardHtml(view, title, { submitLabel = t("llm.10") } = {}) {
  state = view;
  const isOther = Boolean(view.provider && view.provider !== "openai");
  const groups = [
    ["commercial", t("llm.11")],
    ["custom", t("llm.12")],
    ["local", t("llm.13")],
  ];
  const options = groups
    .map(([group, label]) => {
      const items = view.providers
        .filter((provider) => provider.group === group && provider.id !== "openai")
        .map((provider) => `<option value="${esc(provider.id)}" ${view.provider === provider.id ? "selected" : ""}>${esc(provider.label)}</option>`)
        .join("");
      return items ? `<optgroup label="${esc(label)}">${items}</optgroup>` : "";
    })
    .join("");
  return `
    <form id="llm-form" class="card ${isOther ? "llm-mode-other" : ""}" tabindex="-1">
      <div class="card-header">
        <div>
          <div class="card-title">${esc(title)}</div>
          <div class="muted">${t("llm.14")}</div>
        </div>
        <span id="llm-status" class="pill ${view.provider ? "pill-ok" : "pill-info"}">${view.provider ? t("llm.43") : t("llm.none")}</span>
      </div>
      <details class="set-more llm-pick-help">
        <summary class="muted">${t("llm.helpTitle")}</summary>
        <ul class="muted">${["helpKey", "helpGateway", "helpLocal", "helpSubscription", "helpNone"].map((key) => `<li>${t(`llm.${key}`)}</li>`).join("")}</ul>
      </details>
      <div class="llm-openai-head"><strong>OpenAI</strong></div>
      ${openAiPanelHtml(!isOther)}
      <details id="llm-other" class="set-more" ${isOther ? "open" : ""}>
        <summary class="muted">${t("llm.otherProviders")}</summary>
        <div class="field" style="margin-top:10px;">
          <label for="llm-provider">${t("llm.15")}</label>
          <select id="llm-provider" class="select">
            <option value="" ${isOther ? "" : "selected"} disabled>${t("llm.16")}</option>
            ${options}
          </select>
        </div>
        <div id="llm-fields">${isOther ? otherFieldsHtml(view.provider) : ""}</div>
      </details>
      <div id="llm-test-result" class="muted" style="margin:12px 0;"></div>
      <div class="row" style="justify-content:flex-end;">
        <button id="llm-none" class="btn" type="button" ${view.provider ? "" : "disabled"}>${t("llm.useNone")}</button>
        <button id="llm-test" class="btn" type="button">${t("llm.17")}</button>
        <button class="btn btn-primary" type="submit">${esc(submitLabel)}</button>
      </div>
    </form>`;
}

function readForm() {
  const value = (id) => document.getElementById(id)?.value.trim() ?? "";
  if (otherActive()) {
    const provider = document.getElementById("llm-provider").value;
    return {
      provider,
      baseUrl: value("llm-base-url") || null,
      model: value("llm-model"),
      claudeBin: provider === "claude-cli" ? value("llm-claude-bin") || null : undefined,
      apiKey: value("llm-key-input") || undefined,
    };
  }
  return { provider: "openai", baseUrl: null, model: value("llm-oa-model"), apiKey: value("llm-oa-key-input") || undefined };
}

function validate(form) {
  if (!form.provider) return t("llm.18");
  if (!form.model) return t("llm.19");
  const info = providerOf(form.provider);
  if (info?.needsBaseUrl && !form.baseUrl) return t("llm.20");
  if (info?.needsKey && !form.apiKey && !state.hasApiKey) return t("llm.21");
  return null;
}

function setChip(kind, text) {
  const chip = document.getElementById("llm-status");
  if (!chip) return;
  chip.className = `pill ${kind}`;
  chip.textContent = text;
}

function showResult(result) {
  const el = document.getElementById("llm-test-result");
  if (!el) return;
  el.className = result.ok ? "" : "flow-failed-note";
  el.innerHTML = result.ok
    ? `<span class="pill pill-ok">${t("llm.22")}</span> ${esc(result.baseUrl ?? "")} ${t("llm.23", { model: esc(result.model), ms: esc(String(result.ms)) })} <span class="mono">${esc(result.detail)}</span>`
    : `<strong>${t("llm.24")}</strong>: ${esc(result.detail)}`;
  setChip(result.ok ? "pill-ok" : "pill-err", result.ok ? t("llm.chipConnected", { ms: result.ms }) : t("llm.24"));
}

function bindKeyButtons(prefix) {
  // The full stored key lives only in this closure while shown; a re-render drops it.
  let revealed = null;
  const valueEl = document.getElementById(`${prefix}key-value`);
  const revealBtn = document.getElementById(`${prefix}key-reveal`);
  const fetchKey = async () => (await apiFetch("/api/apikey/reveal", { method: "POST", body: "{}" })).apiKey;
  revealBtn?.addEventListener("click", () =>
    withBusy(revealBtn, async () => {
      try {
        revealed = revealed === null ? await fetchKey() : null;
        valueEl.textContent = revealed ?? valueEl.dataset.masked;
        revealBtn.innerHTML = revealed === null ? EYE_ICON : EYE_OFF_ICON;
        revealBtn.setAttribute("aria-pressed", String(revealed !== null));
      } catch (error) {
        showToast(error.message, "err");
      }
    }),
  );
  const copyBtn = document.getElementById(`${prefix}key-copy`);
  copyBtn?.addEventListener("click", () =>
    withBusy(copyBtn, async () => {
      try {
        await copyText(revealed ?? (await fetchKey()));
        showToast(t("llm.25"));
      } catch (error) {
        showToast(error.message, "err");
      }
    }),
  );
  const toggle = document.getElementById(`${prefix}key-toggle`);
  toggle?.addEventListener("click", () => {
    const input = document.getElementById(`${prefix}key-input`);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    toggle.innerHTML = show ? EYE_OFF_ICON : EYE_ICON;
    toggle.setAttribute("aria-pressed", String(show));
  });
}

/** Asks for the provider's model list with the typed key; fills `fill(models, suggested)`. */
async function loadModels(button, form, fill) {
  const needsKey = providerOf(form.provider)?.needsKey;
  if (needsKey && !form.apiKey && !state.hasApiKey) return showToast(t("llm.21"), "err");
  if (providerOf(form.provider)?.needsBaseUrl && !form.baseUrl) return showToast(t("llm.20"), "err");
  await withBusy(button, async () => {
    try {
      const list = await apiFetch("/api/llm/models", { method: "POST", body: JSON.stringify({ provider: form.provider, apiKey: form.apiKey, baseUrl: form.baseUrl }) });
      fill(list.models, list.suggested);
      showToast(t("llm.modelsLoaded", { n: list.models.length }));
    } catch (error) {
      showToast(error.message, "err");
      setChip("pill-err", error.message);
    }
  });
}

function bindOtherFields() {
  bindKeyButtons("llm-");
  bindModelPull(document.getElementById("llm-pull"), () => readForm());
  // The line under the buttons follows the typed address.
  document.getElementById("llm-base-url")?.addEventListener("input", (event) => {
    const target = document.getElementById("llm-pull-target");
    if (target) target.textContent = t("llm.pullTarget", { url: event.target.value.trim() || state.network.ollamaUrl });
  });
  const load = document.getElementById("llm-load");
  load?.addEventListener("click", () =>
    loadModels(load, readForm(), (models, suggested) => {
      document.getElementById("llm-model-list").innerHTML = models.map((id) => `<option value="${esc(id)}"></option>`).join("");
      const input = document.getElementById("llm-model");
      if (!input.value && suggested) input.value = suggested;
    }),
  );
}

/** onSaved runs after a successful save (onboarding starts the install flow there). */
export function bindLlmCard({ onSaved } = {}) {
  const form = document.getElementById("llm-form");
  if (!form) return;
  const select = document.getElementById("llm-provider");
  // While another provider is the active choice only its fields show; closing the section brings OpenAI back.
  const syncMode = () => form.classList.toggle("llm-mode-other", otherActive());
  document.getElementById("llm-other").addEventListener("toggle", syncMode);
  select.addEventListener("change", () => {
    document.getElementById("llm-fields").innerHTML = otherFieldsHtml(select.value);
    bindOtherFields();
    syncMode();
  });
  bindKeyButtons("llm-oa-");
  if (select.value) bindOtherFields();

  const modelSelect = document.getElementById("llm-oa-model");
  const loadBtn = document.getElementById("llm-oa-load");
  loadBtn.addEventListener("click", () =>
    loadModels(loadBtn, { provider: "openai", baseUrl: null, apiKey: document.getElementById("llm-oa-key-input").value.trim() || undefined }, (models, suggested) => {
      const keep = modelSelect.value;
      const pick = state.provider === "openai" && keep && models.includes(keep) ? keep : (suggested ?? models[0]);
      modelSelect.innerHTML = models.map((id) => `<option value="${esc(id)}" ${id === pick ? "selected" : ""}>${esc(id)}${id === suggested ? ` · ${esc(t("llm.suggested"))}` : ""}</option>`).join("");
      setChip("pill-info", t("llm.modelsLoaded", { n: models.length }));
    }),
  );

  const noneBtn = document.getElementById("llm-none");
  noneBtn.addEventListener("click", () =>
    withBusy(noneBtn, async () => {
      try {
        await apiFetch("/api/llm", { method: "PUT", body: JSON.stringify({ provider: null }) });
        showToast(t("llm.noneSaved"));
      } catch (error) {
        showToast(error.message, "err");
      }
      await renderCurrentView();
    }),
  );

  const testBtn = document.getElementById("llm-test");
  testBtn.addEventListener("click", () =>
    withBusy(testBtn, async () => {
      const values = readForm();
      const problem = validate(values);
      if (problem) return showToast(problem, "err");
      try {
        const result = await apiFetch("/api/llm/test", { method: "POST", body: JSON.stringify(values) });
        showResult(result);
        showToast(result.ok ? t("llm.26") : t("llm.27"), result.ok ? undefined : "err");
      } catch (error) {
        showToast(error.message, "err");
      }
    }),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = readForm();
    const problem = validate(values);
    if (problem) return showToast(problem, "err");
    await withBusy(form.querySelector('button[type="submit"]'), async () => {
      try {
        await apiFetch("/api/llm", { method: "PUT", body: JSON.stringify(values) });
        showToast(t("llm.28"));
        if (onSaved) return await onSaved();
      } catch (error) {
        showToast(error.message, "err");
      }
      await renderCurrentView();
    });
  });
}
