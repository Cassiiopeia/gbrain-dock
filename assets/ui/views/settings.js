import { apiFetch, esc, features, runAction, showToast, unavailableNote, withBusy } from "../core.js";
import { bindLlmCard, llmCardHtml } from "./llm.js";

/** Company network: proxy, CA file, certificate checks, npm registry and the Ollama download source. */
function networkFieldsHtml(network) {
  return `
      <div class="card-title" style="margin:6px 0 10px;">회사 네트워크</div>
      <div class="grid-2">
        <div class="field">
          <label for="set-proxy">HTTP(S) 프록시</label>
          <input id="set-proxy" class="input mono" type="url" value="${esc(network.proxy || "")}" placeholder="http://proxy.example.com:8080 (비우면 직접 연결)">
        </div>
        <div class="field">
          <label for="set-noproxy">프록시 제외 호스트</label>
          <input id="set-noproxy" class="input mono" type="text" value="${esc(network.noProxy || "")}" placeholder=".corp.example.com,10.0.0.0">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label for="set-cafile">사내 CA 인증서 파일 (PEM)</label>
          <input id="set-cafile" class="input mono" type="text" value="${esc(network.caFile || "")}" placeholder="C:\\certs\\company-ca.pem">
        </div>
        <div class="field">
          <label for="set-npm">npm 레지스트리 (gbrain 설치용)</label>
          <input id="set-npm" class="input mono" type="url" value="${esc(network.npmRegistry || "")}" placeholder="비우면 registry.npmjs.org">
        </div>
      </div>
      <div class="field">
        <label for="set-ollama-src">Ollama 다운로드 주소</label>
        <input id="set-ollama-src" class="input mono" type="url" value="${esc(network.ollamaReleaseUrl || "")}">
      </div>
      <div class="between" style="margin:4px 0 12px;">
        <div>
          <div><strong>인증서 검사</strong></div>
          <div class="muted">끄면 모든 다운로드와 API 요청이 인증서를 확인하지 않습니다. 사내 CA 파일을 먼저 시도하세요.</div>
        </div>
        <label class="switch">
          <input id="set-verifytls" type="checkbox" ${network.verifyTls ? "checked" : ""}>
        </label>
      </div>`;
}

function settingsFormHtml(settings) {
  return `
    <form id="settings-form" class="card">
      <div class="card-title" style="margin-bottom:14px;">일반 및 네트워크 설정</div>
      <div class="grid-2">
        <div class="field">
          <label for="set-port">gbrain 서버 포트</label>
          <input id="set-port" class="input" type="number" min="1024" max="65535" value="${esc(settings.port)}">
        </div>
        <div class="field">
          <label for="set-ui-port">관리 웹 UI 포트 (127.0.0.1)</label>
          <input id="set-ui-port" class="input" type="number" min="1024" max="65535" value="${esc(settings.uiPort)}">
        </div>
      </div>

      <div class="field">
        <label for="set-datadir">데이터 저장 폴더</label>
        <input id="set-datadir" class="input mono" type="text" value="${esc(settings.dataDir)}" ${features.dataDirEdit ? "" : "readonly"}>
        ${features.dataDirEdit ? "" : unavailableNote("데이터 폴더 변경")}
      </div>

      <div class="grid-2">
        <div class="field">
          <label for="set-upd-src">업데이트 피드 주소</label>
          <input id="set-upd-src" class="input" type="url" value="${esc(settings.updateSource || "")}" placeholder="비우면 GitHub Releases">
        </div>
        <div class="field">
          <label for="set-upd-tok">업데이트 인증 토큰 ${settings.hasUpdateToken ? "(저장됨)" : "(선택)"}</label>
          <input id="set-upd-tok" class="input" type="password" autocomplete="off" placeholder="${settings.hasUpdateToken ? "변경 시에만 입력" : "선택 사항"}">
        </div>
      </div>

      ${networkFieldsHtml(settings.network)}

      <div class="between" style="margin:8px 0 16px;">
        <div>
          <div><strong>${settings.platform === "darwin" ? "macOS 로그인 시 자동 시작 (LaunchAgent)" : "Windows 로그인 시 자동 시작"}</strong></div>
          <div class="muted">${settings.platform === "darwin" ? "메뉴 막대 아이콘" : "트레이"} 및 gbrain 백그라운드 서비스를 자동으로 실행합니다.</div>
        </div>
        <label class="switch">
          <input id="set-autostart" type="checkbox" ${settings.autoStart ? "checked" : ""}>
        </label>
      </div>

      <div class="row" style="justify-content:flex-end;">
        <button class="btn btn-primary" type="submit">설정 저장</button>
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
      showToast("gbrain 서버 포트는 1024~65535 사이의 정수여야 합니다.", "err");
      portInput.focus();
      return;
    }
    if (!Number.isInteger(uiPort) || uiPort < 1024 || uiPort > 65535) {
      showToast("관리 웹 UI 포트는 1024~65535 사이의 정수여야 합니다.", "err");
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
        verifyTls: document.getElementById("set-verifytls").checked,
      },
    };
    await withBusy(form.querySelector('button[type="submit"]'), () =>
      runAction("/api/settings", {
        body: JSON.stringify(patch),
        successMessage: (saved) =>
          saved.uiPort !== uiPort || String(uiPort) !== location.port
            ? `설정이 저장되었습니다. 웹 UI 포트 변경은 재시작 후 http://127.0.0.1:${saved.uiPort} 에 적용됩니다.`
            : "설정이 저장되었습니다.",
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
    ${llmCardHtml(llm, "AI 모델 (LLM)")}
    ${settingsFormHtml(settings)}
  `;

  bindLlmCard();
  bindSettingsForm();
}
