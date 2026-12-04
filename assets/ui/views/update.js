import { apiFetch, esc, features, fmtTime, renderCurrentView, runAction, showToast, unavailableNote, withBusy } from "../core.js";

function fmtGbrainBuild(build) {
  if (!build) return "미설치";
  if (build.version) return build.commit ? `${build.version} (${build.commit.slice(0, 7)})` : build.version;
  if (build.commit) return `커밋 ${build.commit.slice(0, 7)}`;
  return "알 수 없음";
}

function versionCardHtml(updateState) {
  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">gbrain-dock 본체 버전</div>
          <div class="row" style="margin-top:8px;">
            <span>현재 버전: <strong class="mono">${esc(updateState.currentVersion)}</strong></span>
            <span>최신 버전: <strong class="mono">${esc(updateState.latestVersion)}</strong></span>
            <span class="pill ${updateState.hasUpdate ? "pill-warn" : "pill-ok"}">${updateState.hasUpdate ? "업데이트 가능" : "최신 상태"}</span>
          </div>
          <div class="muted" style="margin-top:6px;">마지막 확인: ${esc(fmtTime(updateState.lastCheckedAt))}${updateState.source ? ` · <span class="mono">${esc(updateState.source)}</span>` : ""}</div>
          ${updateState.error ? `<div class="pill pill-err" style="margin-top:6px;">확인 실패: ${esc(updateState.error)}</div>` : ""}
        </div>
        <div class="row">
          <button id="upd-check" class="btn btn-sm" type="button">업데이트 확인</button>
          <button id="upd-apply" class="btn btn-primary btn-sm" type="button" ${updateState.hasUpdate ? "" : "disabled"}>지금 업데이트</button>
        </div>
      </div>
      ${
        updateState.progressPct > 0
          ? `<div class="progress-track" style="margin-top:14px;"><div class="progress-fill" style="width:${updateState.progressPct}%;"></div></div>`
          : ""
      }
      ${updateState.releaseNotes ? `<pre class="code-block" style="margin-top:12px;">${esc(updateState.releaseNotes)}</pre>` : ""}
    </div>`;
}

function updateSettingsCardHtml(updateState) {
  return `
    <div class="card">
      <div class="card-title" style="margin-bottom:12px;">gbrain-dock 본체 업데이트 설정</div>
      <div class="between" style="margin-bottom:12px;">
        <div>
          <div><strong>자동 업데이트</strong></div>
          <div class="muted">새 버전이 출시되면 백그라운드에서 자동 적용합니다.</div>
        </div>
        <label class="switch">
          <input id="upd-auto" type="checkbox" ${updateState.auto ? "checked" : ""}>
        </label>
      </div>
      <div class="field" style="max-width:260px;margin-bottom:0;">
        <label for="upd-channel">배포 채널</label>
        <select id="upd-channel" class="select" ${features.updateChannel ? "" : "disabled"}>
          <option value="stable" ${updateState.channel === "stable" ? "selected" : ""}>stable (안정)</option>
          <option value="beta" ${updateState.channel === "beta" ? "selected" : ""}>beta (미리보기)</option>
        </select>
        ${features.updateChannel ? "" : unavailableNote("배포 채널 선택")}
      </div>
    </div>`;
}

function gbrainCardHtml(gbrain, errorText) {
  if (errorText) {
    return `
      <div class="card">
        <div class="card-title">gbrain 엔진 업데이트</div>
        <div class="muted" style="margin-top:6px;">${esc(errorText)}</div>
      </div>`;
  }
  const busy = Boolean(gbrain.inProgress);
  const isPinned = gbrain.channel !== "stable";
  const statusPill = busy
    ? `<span class="pill pill-info">${gbrain.inProgress.action === "rollback" ? "되돌리는 중" : "업데이트 중"} (${esc(gbrain.inProgress.phase)})</span>`
    : `<span class="pill ${gbrain.updateAvailable ? "pill-warn" : "pill-ok"}">${gbrain.updateAvailable ? "업데이트 가능" : "최신 상태"}</span>`;

  return `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">gbrain 엔진 업데이트</div>
          <div class="row" style="margin-top:8px;">
            <span>설치된 버전: <strong class="mono">${esc(fmtGbrainBuild(gbrain.current))}</strong></span>
            <span>최신 버전: <strong class="mono">${esc(fmtGbrainBuild(gbrain.latest))}</strong></span>
            ${statusPill}
          </div>
          <div class="muted" style="margin-top:6px;">
            추적 대상: <span class="mono">${esc(gbrain.channel)}</span> · 마지막 확인: ${esc(fmtTime(gbrain.lastCheckAt))}
            ${gbrain.rollbackTo ? ` · 백업: <span class="mono">${esc(fmtGbrainBuild(gbrain.rollbackTo))}</span>` : ""}
          </div>
          ${gbrain.lastCheckError ? `<div class="pill pill-err" style="margin-top:6px;">확인 실패: ${esc(gbrain.lastCheckError)}</div>` : ""}
          ${gbrain.autoHold ? `<div class="pill pill-warn" style="margin-top:6px;">자동 업데이트 보류: ${esc(gbrain.autoHold)}</div>` : ""}
          ${gbrain.lastResult?.error ? `<div class="pill pill-err" style="margin-top:6px;">마지막 결과 오류: ${esc(gbrain.lastResult.error)}</div>` : ""}
        </div>
        <div class="row">
          <button id="gb-check" class="btn btn-sm" type="button" ${busy ? "disabled" : ""}>업데이트 확인</button>
          <button id="gb-apply" class="btn btn-primary btn-sm" type="button" ${busy || !gbrain.updateAvailable ? "disabled" : ""}>지금 업데이트</button>
          <button id="gb-rollback" class="btn btn-danger btn-sm" type="button" ${busy || !gbrain.rollbackTo ? "disabled" : ""}>이전 버전으로 되돌리기</button>
        </div>
      </div>

      <div class="between" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
        <div>
          <div><strong>gbrain 자동 업데이트</strong></div>
          <div class="muted">새 버전이 나오면 백업 후 자동으로 설치·검증합니다. 실패 시 자동 복구됩니다.</div>
        </div>
        <label class="switch">
          <input id="gb-auto" type="checkbox" ${gbrain.autoUpdate ? "checked" : ""}>
        </label>
      </div>

      <form id="gb-pin-form" class="row" style="margin-top:12px;align-items:flex-end;">
        <div class="field" style="flex:1;min-width:220px;margin-bottom:0;">
          <label for="gb-channel">버전 고정 / 추적 채널 (stable = 최신 안정 추적, 그 외 = 태그 또는 커밋 고정)</label>
          <input id="gb-channel" class="input mono" type="text" value="${esc(gbrain.channel)}" placeholder="stable 또는 태그/커밋 해시">
        </div>
        <button class="btn btn-sm" type="submit">적용</button>
        ${isPinned ? `<button id="gb-unpin" class="btn btn-ghost btn-sm" type="button">고정 해제 (stable)</button>` : ""}
      </form>
    </div>`;
}

function bindUpdateActions() {
  const updateAction = (btn, path, body, message) => withBusy(btn, () => runAction(path, { body, successMessage: message }));

  const checkBtn = document.getElementById("upd-check");
  checkBtn?.addEventListener("click", () => updateAction(checkBtn, "/api/update/check", "{}", "업데이트 확인 완료"));

  const applyBtn = document.getElementById("upd-apply");
  applyBtn?.addEventListener("click", () => updateAction(applyBtn, "/api/update/apply", "{}", "업데이트가 적용되었습니다."));

  document.getElementById("upd-auto")?.addEventListener("change", (event) =>
    runAction("/api/update/settings", { body: JSON.stringify({ auto: event.target.checked }), successMessage: "자동 업데이트 설정을 변경했습니다." }),
  );
  document.getElementById("upd-channel")?.addEventListener("change", (event) =>
    runAction("/api/update/settings", { body: JSON.stringify({ channel: event.target.value }), successMessage: `채널을 ${event.target.value}로 변경했습니다.` }),
  );

  const gbCheckBtn = document.getElementById("gb-check");
  gbCheckBtn?.addEventListener("click", () => updateAction(gbCheckBtn, "/api/gbrain/update/check", "{}", "gbrain 업데이트를 확인했습니다."));

  const gbApplyBtn = document.getElementById("gb-apply");
  gbApplyBtn?.addEventListener("click", () => updateAction(gbApplyBtn, "/api/gbrain/update/apply", "{}", "gbrain 업데이트를 시작했습니다."));

  const gbRollbackBtn = document.getElementById("gb-rollback");
  gbRollbackBtn?.addEventListener("click", () => updateAction(gbRollbackBtn, "/api/gbrain/update/rollback", "{}", "이전 버전으로 되돌리기를 시작했습니다."));

  document.getElementById("gb-auto")?.addEventListener("change", async (event) => {
    try {
      await apiFetch("/api/gbrain/update/settings", { method: "POST", body: JSON.stringify({ autoUpdate: event.target.checked }) });
      showToast("gbrain 자동 업데이트 설정을 변경했습니다.");
    } catch (error) {
      showToast(error.message, "err");
    }
    await renderCurrentView();
  });

  const pinForm = document.getElementById("gb-pin-form");
  pinForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("gb-channel");
    const channel = input.value.trim();
    if (!channel) {
      showToast("채널(stable) 또는 고정할 태그/커밋을 입력해 주세요.", "err");
      input.focus();
      return;
    }
    await withBusy(pinForm.querySelector('button[type="submit"]'), () =>
      runAction("/api/gbrain/update/settings", {
        body: JSON.stringify({ channel }),
        successMessage: channel === "stable" ? "최신 안정 버전(stable) 추적으로 변경했습니다." : `gbrain 버전을 ${channel}(으)로 고정했습니다.`,
      }),
    );
  });

  const unpinBtn = document.getElementById("gb-unpin");
  unpinBtn?.addEventListener("click", () =>
    updateAction(unpinBtn, "/api/gbrain/update/settings", JSON.stringify({ channel: "stable" }), "고정을 해제하고 stable 채널로 복귀했습니다."),
  );
}

export async function renderUpdate(root) {
  const [updateState, gbrainResult] = await Promise.all([
    apiFetch("/api/update"),
    apiFetch("/api/gbrain/update").then(
      (data) => ({ data, error: null }),
      (error) => ({ data: null, error: error.message }),
    ),
  ]);

  root.innerHTML = `
    ${versionCardHtml(updateState)}
    ${updateSettingsCardHtml(updateState)}
    ${gbrainCardHtml(gbrainResult.data, gbrainResult.error)}
  `;

  bindUpdateActions();
}
