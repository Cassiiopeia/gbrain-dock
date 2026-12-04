import { apiFetch, closeModal, esc, features, openModal, renderCurrentView, runAction, showToast, unavailableNote } from "../core.js";

function captureCardHtml(capture) {
  return `
      <div class="card">
        <div class="card-title" style="margin-bottom:12px;">세션 캡처 및 보안</div>
        <div class="between" style="margin-bottom:12px;">
          <div>
            <div><strong>대화 원문 저장</strong></div>
            <div class="muted">에이전트 세션 원문을 gbrain에 기록합니다.</div>
          </div>
          <label class="switch">
            <input id="cap-sessions" type="checkbox" ${capture.sessions ? "checked" : ""}>
          </label>
        </div>
        <div class="between">
          <div>
            <div><strong>비밀값 마스킹</strong></div>
            <div class="muted">API Key, 토큰 등 민감 문자열을 저장 전 마스킹합니다.</div>
          </div>
          <label class="switch">
            <input id="cap-mask" type="checkbox" ${capture.maskSecrets ? "checked" : ""}>
          </label>
        </div>
      </div>`;
}

function scheduleCardHtml(capture) {
  return `
      <div class="card">
        <div class="card-title" style="margin-bottom:12px;">작업 요약 스케줄</div>
        <div class="field">
          <label for="cap-schedule">실행 주기</label>
          <select id="cap-schedule" class="select" ${features.summarySchedule ? "" : "disabled"}>
            <option value="daily" ${capture.schedule === "daily" ? "selected" : ""}>매일</option>
            <option value="hourly" ${capture.schedule === "hourly" ? "selected" : ""}>매시간</option>
            <option value="manual" ${capture.schedule === "manual" ? "selected" : ""}>수동 실행만</option>
          </select>
        </div>
        <div class="field" style="margin-bottom:0;">
          <label for="cap-time">일일 요약 시각</label>
          <input id="cap-time" class="input" type="time" value="${esc(capture.scheduleTime)}" ${capture.schedule !== "daily" || !features.summarySchedule ? "disabled" : ""}>
        </div>
        ${features.summarySchedule ? "" : unavailableNote("요약 스케줄(gbrain-dock summarize)")}
      </div>`;
}

function worklogCardHtml(worklogs) {
  return `
    <div class="card">
      <div class="card-title" style="margin-bottom:10px;">최근 작업 요약 (Worklog)</div>
      ${features.worklogs ? "" : unavailableNote("Worklog 목록")}
      <div class="table-wrap" ${features.worklogs ? "" : 'style="display:none;"'}>
        <table class="table">
          <thead><tr><th>날짜</th><th>제목</th><th>세션 / 도구</th><th>요약</th><th></th></tr></thead>
          <tbody>
            ${
              worklogs.length
                ? worklogs
                    .map(
                      (worklog) => `
              <tr>
                <td class="mono">${esc(worklog.date)}</td>
                <td><strong>${esc(worklog.title)}</strong></td>
                <td>${esc(worklog.sessionCount)}회 <span class="muted">(${esc(worklog.tools.join(", "))})</span></td>
                <td>${esc(worklog.summary)}</td>
                <td><button class="btn btn-sm worklog-view" type="button" data-date="${esc(worklog.date)}" data-id="${esc(worklog.id)}">보기</button></td>
              </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="5" class="muted">아직 생성된 작업 요약이 없습니다.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>`;
}

function bindCaptureActions(root) {
  const saveCapture = async (patch) => {
    try {
      await apiFetch("/api/capture", { method: "POST", body: JSON.stringify(patch) });
      showToast("요약/세션 설정이 저장되었습니다.");
    } catch (error) {
      showToast(error.message, "err");
    }
    await renderCurrentView();
  };
  document.getElementById("cap-sessions")?.addEventListener("change", (event) => void saveCapture({ sessions: event.target.checked }));
  document.getElementById("cap-mask")?.addEventListener("change", (event) => void saveCapture({ maskSecrets: event.target.checked }));
  document.getElementById("cap-schedule")?.addEventListener("change", (event) => void saveCapture({ schedule: event.target.value }));
  document.getElementById("cap-time")?.addEventListener("change", (event) => void saveCapture({ scheduleTime: event.target.value }));
  root.querySelectorAll(".worklog-view").forEach((button) => button.addEventListener("click", () => openWorklogModal(button.dataset.date, button.dataset.id)));
}

export async function renderCapture(root) {
  const capture = await apiFetch("/api/capture");
  root.innerHTML = `
    <div class="grid-2">
      ${captureCardHtml(capture)}
      ${scheduleCardHtml(capture)}
    </div>
    ${worklogCardHtml(capture.worklogs)}
  `;
  bindCaptureActions(root);
}

async function openWorklogModal(date, id) {
  try {
    const page = await apiFetch(`/api/worklogs/page?date=${encodeURIComponent(date)}&id=${encodeURIComponent(id)}`);
    openModal({
      title: `작업 요약 ${page.date}`,
      bodyHtml: `<pre class="mono" style="white-space:pre-wrap;">${esc(page.markdown)}</pre>`,
      footerButtons: [{ label: "닫기", cls: "btn-primary", onClick: closeModal }],
    });
  } catch (error) {
    // Click handler: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}
