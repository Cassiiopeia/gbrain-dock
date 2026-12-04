import { apiFetch, closeModal, esc, openModal, renderCurrentView, runAction, showToast, withBusy } from "../core.js";

const CONNECTION_META = {
  dock: { label: "연결됨 (관리됨)", cls: "pill-ok" },
  not_connected: { label: "미연결", cls: "pill-muted" },
  user: { label: "직접 만든 연결", cls: "pill-info" },
  modified: { label: "수정됨 (보호)", cls: "pill-warn" },
  official: { label: "공식 연결", cls: "pill-info" },
  mixed: { label: "혼합 상태", cls: "pill-warn" },
};

const VERIFICATION_LABEL = {
  verified: "검증됨",
  mcp_only: "MCP만 지원",
  unverified: "미검증",
};

const OP_LABEL = {
  file_write: "파일 쓰기",
  file_remove: "파일 제거",
  json_set: "설정 변경",
  json_remove: "설정 제거",
  block_upsert: "지침 추가/수정",
  block_remove: "지침 제거",
  run: "명령 실행",
  skip: "건너뜀",
};

function renderStepDiff(step) {
  let cls = "mod";
  let badge = OP_LABEL[step.op] ?? step.op;
  if (step.op === "file_write" || step.op === "json_set" || step.op === "block_upsert") {
    cls = "add";
  } else if (step.op === "file_remove" || step.op === "json_remove" || step.op === "block_remove") {
    cls = "rem";
  } else if (step.op === "skip") {
    cls = "skip";
  }

  let detail = "";
  if (step.op === "file_write") detail = `${step.bytes ?? "?"} bytes${step.sha256 ? `, sha256 ${step.sha256.slice(0, 12)}…` : ""}`;
  else if (step.op === "json_set") detail = `${step.pointer.join(".")} = ${JSON.stringify(step.value, null, 2)}`;
  else if (step.op === "block_upsert") detail = `[block:${step.id}] ${step.lines ?? "?"}줄`;
  else if (step.op === "run") detail = (step.argv ?? []).join(" ");
  else if (step.op === "skip") detail = `사유: ${step.reason}`;

  return `
    <div class="diff-step">
      <div class="between">
        <div class="row">
          <span class="diff-op ${cls}">${esc(badge)}</span>
          <strong>${esc(step.summary)}</strong>
        </div>
        ${step.path ? `<span class="muted mono">${esc(step.path)}</span>` : ""}
      </div>
      ${detail ? `<pre class="code-block">${esc(detail)}</pre>` : ""}
    </div>
  `;
}

function planWarningsHtml(plan) {
  return plan.warnings?.length
    ? `<div class="card" style="border-color:var(--warn);background:var(--warn-soft);padding:10px 12px;">
          ${plan.warnings.map((warning) => `<div>⚠ ${esc(warning)}</div>`).join("")}
        </div>`
    : "";
}

async function openHarnessPlanModal(harness, targetId, operation) {
  try {
    const plan = await apiFetch("/api/harnesses/plan", {
      method: "POST",
      body: JSON.stringify({ harness, targetId, operation }),
    });

    const opLabel = operation === "install" ? "연결 적용" : "연결 해제";
    openModal({
      title: `변경 내역 미리보기 — ${plan.target.label} (${opLabel})`,
      bodyHtml: `
        <div class="muted">적용 전 변경 내역을 확인하세요. 실제 반영은 아래 확인 버튼을 눌러야 실행됩니다.</div>
        ${planWarningsHtml(plan)}
        <div class="diff-list">
          ${plan.steps.map(renderStepDiff).join("")}
        </div>
      `,
      footerButtons: [
        { label: "취소", cls: "btn-ghost", onClick: closeModal },
        {
          label: `${opLabel} 확인 및 실행`,
          cls: operation === "remove" ? "btn-danger" : "btn-primary",
          onClick: () =>
            runAction("/api/harnesses/apply", {
              body: JSON.stringify({ harness, targetId, operation, confirmed: true }),
              onSuccess: closeModal,
              successMessage: (result) => `${plan.target.label}: ${result.appliedSteps}개 단계 적용 완료`,
            }),
        },
      ],
    });
  } catch (error) {
    // Plan request failed: report it and leave the modal closed.
    showToast(error.message, "err");
  }
}

function harnessToggleHtml(item) {
  const harnessId = esc(item.target.harness);
  const targetId = esc(item.target.id);
  const previewOp = item.enabled ? "remove" : "install";
  return `
                      <label class="switch" title="${item.enabled ? "끄면 pgb가 쓴 연결만 제거합니다" : "켜면 이 프로필에 gbrain 연결을 설치합니다"}">
                        <input class="harness-toggle" type="checkbox" data-h="${harnessId}" data-id="${targetId}" ${item.enabled ? "checked" : ""}>
                      </label>
                      <button class="btn btn-sm harness-act" data-h="${harnessId}" data-id="${targetId}" data-op="${previewOp}">미리보기</button>`;
}

function harnessStateHtml(item) {
  const meta = CONNECTION_META[item.connection] ?? CONNECTION_META.not_connected;
  const extra = [
    item.optedOut ? `<span class="pill pill-muted">사용자가 끔</span>` : "",
    item.isNew ? `<span class="pill pill-info">새 프로필</span>` : "",
  ].join(" ");
  return `<span class="pill ${meta.cls}">${esc(meta.label)}</span> ${extra}`;
}

function bindHarnessToggles(root) {
  root.querySelectorAll(".harness-toggle").forEach((input) => {
    input.addEventListener("change", async () => {
      const operation = input.checked ? "install" : "remove";
      input.disabled = true;
      try {
        const result = await apiFetch("/api/harnesses/apply", {
          method: "POST",
          body: JSON.stringify({ harness: input.dataset.h, targetId: input.dataset.id, operation, confirmed: true }),
        });
        showToast(`${result.item.target.label}: ${input.checked ? "연결했습니다" : "연결을 해제했습니다"} (${result.appliedSteps}개 단계)`);
      } catch (error) {
        showToast(error.message, "err");
      }
      await renderCurrentView();
    });
  });
  root.querySelectorAll(".harness-act").forEach((button) => {
    button.addEventListener("click", () =>
      withBusy(button, () => openHarnessPlanModal(button.dataset.h, button.dataset.id, button.dataset.op)),
    );
  });
}

export async function renderHarnesses(root) {
  const items = await apiFetch("/api/harnesses");

  root.innerHTML = `
    <div class="card">
      <div class="between">
        <div>
          <div class="card-title">발견된 에이전트 하네스 프로필</div>
          <div class="muted">프로필마다 연결을 켜고 끌 수 있습니다. 끈 프로필은 자동으로 다시 연결하지 않으며, pgb가 만들지 않은 설정은 표시만 하고 건드리지 않습니다.</div>
        </div>
      </div>
    </div>

    <div class="card table-wrap" style="padding:0;">
      <table class="table">
        <thead>
          <tr>
            <th>프로필</th>
            <th>경로</th>
            <th>상태</th>
            <th>검증</th>
            <th>연결</th>
          </tr>
        </thead>
        <tbody>
          ${
            items.length
              ? items
                  .map((item) => {
                    return `
                <tr>
                  <td>
                    <strong>${esc(item.target.label)}</strong>
                    ${item.notes?.length ? `<div class="muted" style="margin-top:3px;">${esc(item.notes[0])}</div>` : ""}
                  </td>
                  <td class="mono muted">${esc(item.target.root)}</td>
                  <td>${harnessStateHtml(item)}</td>
                  <td><span class="pill pill-muted">${esc(VERIFICATION_LABEL[item.verification] ?? item.verification)}</span></td>
                  <td>
                    <div class="row" style="flex-wrap:nowrap;">
                      ${harnessToggleHtml(item)}
                    </div>
                  </td>
                </tr>`;
                  })
                  .join("")
              : `<tr><td colspan="5" class="muted">발견된 AI 도구 프로필이 없습니다.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  `;

  bindHarnessToggles(root);
}
