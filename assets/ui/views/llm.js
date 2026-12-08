// LLM provider card shared by onboarding and settings: pick a provider, base URL, model and key (or none), test the
// connection with the unsaved values, then save. The stored key is shown masked; the eye button reveals it on demand.

import { apiFetch, copyText, esc, renderCurrentView, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";

const EYE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>`;

const EYE_OFF_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

const COPY_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

/** Short help under the form, per provider. */
const PROVIDER_HELP = {
  openai: t("llm.01"),
  anthropic: t("llm.02"),
  google: t("llm.03"),
  "openai-compatible": t("llm.04"),
  "google-compatible": t("llm.05"),
  ollama: t("llm.06"),
  "claude-cli": t("llm.07"),
};

let state = null;

function providerOf(id) {
  return state?.providers.find((provider) => provider.id === id) ?? null;
}

function formFieldsHtml(providerId) {
  const info = providerOf(providerId);
  if (!info) return `<div class="muted">${t("llm.08")}</div>`;
  const same = state.provider === providerId;
  const baseUrl = same ? state.baseUrl : "";
  const model = same ? state.model : "";
  const isClaude = providerId === "claude-cli";
  const isOllama = providerId === "ollama";
  const keyStored = state.hasApiKey && info.needsKey;
  return `
    <div class="muted" style="margin-bottom:12px;">${esc(PROVIDER_HELP[providerId] ?? "")}</div>
    <div class="grid-2">
      ${
        isClaude
          ? `<div class="field">
        <label for="llm-claude-bin">${t("llm.29")}</label>
        <input id="llm-claude-bin" class="input mono" type="text" value="${esc(state.claudeBin ?? "")}" placeholder="${t("llm.30")}">
      </div>`
          : `<div class="field">
        <label for="llm-base-url">${isOllama ? t("llm.31") : info.needsBaseUrl ? t("llm.32") : t("llm.33")}</label>
        <input id="llm-base-url" class="input mono" type="url" value="${esc(baseUrl)}" placeholder="${esc(isOllama ? "http://127.0.0.1:11434" : info.defaultBaseUrl ?? "")}">
      </div>`
      }
      <div class="field">
        <label for="llm-model">${t("llm.09")}</label>
        <input id="llm-model" class="input mono" type="text" value="${esc(model)}" placeholder="${esc(info.exampleModel)}">
      </div>
    </div>
    ${
      info.needsKey
        ? `${
            keyStored
              ? `<div class="field"><label>${t("llm.35")}</label><div class="row apikey-view">
        <code id="llm-key-value" class="input mono apikey-value" data-masked="${esc(state.apiKeyMasked || t("llm.34"))}">${esc(state.apiKeyMasked || t("llm.34"))}</code>
        <button id="llm-key-reveal" class="btn btn-sm btn-icon" type="button" aria-pressed="false" aria-label="${t("llm.36")}" title="${t("llm.36")}">${EYE_ICON}</button>
        <button id="llm-key-copy" class="btn btn-sm" type="button" title="${t("llm.37")}">${COPY_ICON}${t("llm.38")}</button>
      </div></div>`
              : ""
          }
      <div class="field">
        <label for="llm-key-input">${keyStored ? t("llm.39") : t("llm.apiKey")}</label>
        <div class="row" style="flex-wrap:nowrap;">
          <input id="llm-key-input" class="input mono" style="flex:1;" type="password" autocomplete="off" placeholder="${keyStored ? t("llm.40") : "sk-..."}">
          <button id="llm-key-toggle" class="btn btn-sm btn-icon" type="button" aria-pressed="false" aria-label="${t("llm.41")}" title="${t("llm.41")}">${EYE_ICON}</button>
        </div>
      </div>`
        : `<div class="muted" style="margin-bottom:12px;">${t("llm.42")}</div>`
    }
    <div id="llm-test-result" class="muted" style="margin-bottom:12px;"></div>`;
}

/** The card; `title` and the save label differ between onboarding and settings. */
export function llmCardHtml(view, title, { submitLabel = t("llm.10") } = {}) {
  state = view;
  const groups = [
    ["commercial", t("llm.11")],
    ["custom", t("llm.12")],
    ["local", t("llm.13")],
  ];
  const options = groups
    .map(([group, label]) => {
      const items = view.providers
        .filter((provider) => provider.group === group)
        .map((provider) => `<option value="${esc(provider.id)}" ${view.provider === provider.id ? "selected" : ""}>${esc(provider.label)}</option>`)
        .join("");
      return items ? `<optgroup label="${esc(label)}">${items}</optgroup>` : "";
    })
    .join("");
  return `
    <form id="llm-form" class="card">
      <div class="card-header">
        <div>
          <div class="card-title">${esc(title)}</div>
          <div class="muted">${t("llm.14")}</div>
        </div>
        <span class="pill ${view.provider ? "pill-ok" : "pill-warn"}">${view.provider ? t("llm.43") : t("llm.44")}</span>
      </div>
      <div class="field">
        <label for="llm-provider">${t("llm.15")}</label>
        <select id="llm-provider" class="select">
          <option value="" ${view.provider ? "" : "selected"} disabled>${t("llm.16")}</option>
          ${options}
        </select>
      </div>
      <div id="llm-fields">${formFieldsHtml(view.provider)}</div>
      <div class="row" style="justify-content:flex-end;">
        <button id="llm-test" class="btn" type="button">${t("llm.17")}</button>
        <button class="btn btn-primary" type="submit">${esc(submitLabel)}</button>
      </div>
    </form>`;
}

function readForm() {
  const provider = document.getElementById("llm-provider").value;
  const value = (id) => document.getElementById(id)?.value.trim() ?? "";
  return {
    provider,
    baseUrl: value("llm-base-url") || null,
    model: value("llm-model"),
    claudeBin: provider === "claude-cli" ? value("llm-claude-bin") || null : undefined,
    apiKey: value("llm-key-input") || undefined,
  };
}

function validate(form) {
  if (!form.provider) return t("llm.18");
  if (!form.model) return t("llm.19");
  if (providerOf(form.provider)?.needsBaseUrl && !form.baseUrl) return t("llm.20");
  const info = providerOf(form.provider);
  if (info?.needsKey && !form.apiKey && !(state.hasApiKey && info.needsKey)) return t("llm.21");
  return null;
}

function showResult(result) {
  const el = document.getElementById("llm-test-result");
  if (!el) return;
  el.className = result.ok ? "" : "flow-failed-note";
  el.innerHTML = result.ok
    ? `<span class="pill pill-ok">${t("llm.22")}</span> ${esc(result.baseUrl ?? "")} ${t("llm.23", { model: esc(result.model), ms: esc(String(result.ms)) })} <span class="mono">${esc(result.detail)}</span>`
    : `<strong>${t("llm.24")}</strong>: ${esc(result.detail)}`;
}

function bindKeyButtons() {
  // The full stored key lives only in this closure while shown; a re-render drops it.
  let revealed = null;
  const valueEl = document.getElementById("llm-key-value");
  const revealBtn = document.getElementById("llm-key-reveal");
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
  const copyBtn = document.getElementById("llm-key-copy");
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
  const toggle = document.getElementById("llm-key-toggle");
  toggle?.addEventListener("click", () => {
    const input = document.getElementById("llm-key-input");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    toggle.innerHTML = show ? EYE_OFF_ICON : EYE_ICON;
    toggle.setAttribute("aria-pressed", String(show));
  });
}

/** onSaved runs after a successful save (onboarding starts the install flow there). */
export function bindLlmCard({ onSaved } = {}) {
  const form = document.getElementById("llm-form");
  if (!form) return;
  const select = document.getElementById("llm-provider");
  select.addEventListener("change", () => {
    document.getElementById("llm-fields").innerHTML = formFieldsHtml(select.value);
    bindKeyButtons();
  });
  bindKeyButtons();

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
