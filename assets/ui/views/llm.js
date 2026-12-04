// LLM provider card shared by onboarding and settings: pick a provider, base URL, model and key (or none), test the
// connection with the unsaved values, then save. The stored key is shown masked; the eye button reveals it on demand.

import { apiFetch, copyText, esc, renderCurrentView, showToast, withBusy } from "../core.js";

const EYE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>`;

const EYE_OFF_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-7 0-11-7-11-7a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

const COPY_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

/** Short help under the form, per provider. */
const PROVIDER_HELP = {
  openai: "OpenAI API 키(platform.openai.com)로 연결합니다. Base URL은 비워 두면 api.openai.com/v1 입니다.",
  anthropic: "Anthropic API 키(console.anthropic.com)로 연결합니다. Base URL은 비워 두면 api.anthropic.com 입니다.",
  google: "Google AI Studio의 Gemini API 키로 연결합니다. Base URL은 비워 두면 generativelanguage.googleapis.com/v1beta 입니다.",
  "openai-compatible": "사내 LLM이나 사설 게이트웨이(vLLM, LiteLLM, Azure 게이트웨이 등)의 OpenAI 호환 주소입니다. 주소는 보통 /v1 로 끝납니다.",
  "google-compatible": "Gemini generateContent 형식을 따르는 사내 게이트웨이 주소입니다(예: https://gateway.example.com/v1beta).",
  ollama: "Ollama 서버의 모델을 씁니다. 주소를 비우면 이 PC의 Ollama(임베딩과 같은 서버)를 씁니다. 먼저 ollama pull <모델>로 받아 두세요.",
  "claude-cli": "Claude Code CLI(claude -p)를 호출합니다. 키가 필요 없고 claude에 로그인된 계정을 씁니다. claude가 PATH에 없으면 실행 파일 경로를 넣으세요.",
};

let state = null;

function providerOf(id) {
  return state?.providers.find((provider) => provider.id === id) ?? null;
}

function formFieldsHtml(providerId) {
  const info = providerOf(providerId);
  if (!info) return `<div class="muted">사용할 LLM 제공자를 고르세요.</div>`;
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
        <label for="llm-claude-bin">claude 실행 파일 (선택)</label>
        <input id="llm-claude-bin" class="input mono" type="text" value="${esc(state.claudeBin ?? "")}" placeholder="비우면 PATH의 claude">
      </div>`
          : `<div class="field">
        <label for="llm-base-url">${isOllama ? "Ollama 주소 (선택)" : info.needsBaseUrl ? "Base URL (필수)" : "Base URL (선택)"}</label>
        <input id="llm-base-url" class="input mono" type="url" value="${esc(baseUrl)}" placeholder="${esc(isOllama ? "http://127.0.0.1:11434" : info.defaultBaseUrl ?? "")}">
      </div>`
      }
      <div class="field">
        <label for="llm-model">모델</label>
        <input id="llm-model" class="input mono" type="text" value="${esc(model)}" placeholder="${esc(info.exampleModel)}">
      </div>
    </div>
    ${
      info.needsKey
        ? `${
            keyStored
              ? `<div class="field"><label>저장된 API Key</label><div class="row apikey-view">
        <code id="llm-key-value" class="input mono apikey-value" data-masked="${esc(state.apiKeyMasked || "저장됨")}">${esc(state.apiKeyMasked || "저장됨")}</code>
        <button id="llm-key-reveal" class="btn btn-sm btn-icon" type="button" aria-pressed="false" aria-label="전체 키 보기" title="전체 키 보기">${EYE_ICON}</button>
        <button id="llm-key-copy" class="btn btn-sm" type="button" title="전체 키 복사">${COPY_ICON}복사</button>
      </div></div>`
              : ""
          }
      <div class="field">
        <label for="llm-key-input">${keyStored ? "새 API Key로 변경 (선택)" : "API Key"}</label>
        <div class="row" style="flex-wrap:nowrap;">
          <input id="llm-key-input" class="input mono" style="flex:1;" type="password" autocomplete="off" placeholder="${keyStored ? "변경할 경우에만 입력" : "sk-..."}">
          <button id="llm-key-toggle" class="btn btn-sm btn-icon" type="button" aria-pressed="false" aria-label="입력한 키 보기" title="입력한 키 보기">${EYE_ICON}</button>
        </div>
      </div>`
        : `<div class="muted" style="margin-bottom:12px;">이 제공자는 API Key가 필요 없습니다.</div>`
    }
    <div id="llm-test-result" class="muted" style="margin-bottom:12px;"></div>`;
}

/** The card; `title` and the save label differ between onboarding and settings. */
export function llmCardHtml(view, title, { submitLabel = "저장" } = {}) {
  state = view;
  const groups = [
    ["commercial", "상용 LLM"],
    ["custom", "사내 LLM · 사설 게이트웨이"],
    ["local", "로컬"],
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
          <div class="muted">요약과 gbrain의 chat·검색어 확장에 쓸 LLM입니다. 키는 이 사용자 계정 전용 저장소(Windows DPAPI, macOS 키체인)에 저장하고 화면에는 일부만 표시합니다.</div>
        </div>
        <span class="pill ${view.provider ? "pill-ok" : "pill-warn"}">${view.provider ? "설정됨" : "미설정"}</span>
      </div>
      <div class="field">
        <label for="llm-provider">제공자</label>
        <select id="llm-provider" class="select">
          <option value="" ${view.provider ? "" : "selected"} disabled>선택하세요</option>
          ${options}
        </select>
      </div>
      <div id="llm-fields">${formFieldsHtml(view.provider)}</div>
      <div class="row" style="justify-content:flex-end;">
        <button id="llm-test" class="btn" type="button">연결 테스트</button>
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
  if (!form.provider) return "제공자를 선택해 주세요.";
  if (!form.model) return "모델 이름을 입력해 주세요.";
  if (providerOf(form.provider)?.needsBaseUrl && !form.baseUrl) return "이 제공자는 Base URL이 필요합니다.";
  const info = providerOf(form.provider);
  if (info?.needsKey && !form.apiKey && !(state.hasApiKey && info.needsKey)) return "API Key를 입력해 주세요.";
  return null;
}

function showResult(result) {
  const el = document.getElementById("llm-test-result");
  if (!el) return;
  el.className = result.ok ? "" : "flow-failed-note";
  el.innerHTML = result.ok
    ? `<span class="pill pill-ok">연결됨</span> ${esc(result.baseUrl ?? "")} · ${esc(result.model)} · ${esc(String(result.ms))}ms · 응답: <span class="mono">${esc(result.detail)}</span>`
    : `<strong>연결 실패</strong>: ${esc(result.detail)}`;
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
        showToast("API Key를 클립보드에 복사했습니다.");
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
        showToast(result.ok ? "연결 테스트 통과" : "연결 테스트 실패", result.ok ? undefined : "err");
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
        showToast("LLM 설정을 저장했습니다.");
        if (onSaved) return await onSaved();
      } catch (error) {
        showToast(error.message, "err");
      }
      await renderCurrentView();
    });
  });
}
