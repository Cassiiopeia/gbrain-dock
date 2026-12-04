import { apiFetch, esc, features, fmtTime, renderCurrentView, runAction, showToast, unavailableNote, withBusy } from "../core.js";

let pollTimer = null;

const STATUS_META = {
  idle: { label: "대기", cls: "pill-muted" },
  indexing: { label: "색인 중", cls: "pill-info" },
  error: { label: "오류", cls: "pill-err" },
};

function folderStatusHtml(folder) {
  const meta = STATUS_META[folder.status] ?? STATUS_META.idle;
  return `<span class="pill ${meta.cls}" title="${esc(folder.error ?? "")}">${meta.label}</span>`;
}

/** Engine ingest runs in the background (folders come back "indexing"); the mock finishes at once. */
function ingestMessage(folders, done) {
  return folders.some((folder) => folder.status === "indexing") ? "색인을 시작했습니다. 백그라운드에서 진행됩니다." : done;
}

function countText(folder) {
  return folder.docCount === null || folder.docCount === undefined ? "-" : `${esc(folder.docCount)}건`;
}

function timeText(folder) {
  return esc(folder.lastIndexedAt ? fmtTime(folder.lastIndexedAt) : "아직 색인 안 됨");
}

function folderButtonsHtml(path, { canRemove, canOpen = true }) {
  return `
                      <div class="row">
                        <button class="btn btn-sm folder-ingest" data-path="${esc(path)}" ${features.ingest ? "" : "disabled"}>지금 색인</button>
                        ${canOpen ? `<button class="btn btn-sm folder-open" data-path="${esc(path)}">열기</button>` : ""}
                        ${canRemove ? `<button class="btn btn-danger btn-sm folder-del" data-path="${esc(path)}">제거</button>` : ""}
                      </div>`;
}

function subfolderRowsHtml(folder) {
  if (!folder.wildcard) return "";
  if (!folder.folders.length) return `<tr><td colspan="5" class="muted" style="padding-left:28px;">└ 패턴과 일치하는 폴더가 아직 없습니다.</td></tr>`;
  return folder.folders
    .map(
      (sub) => `
                  <tr>
                    <td class="mono muted" style="padding-left:28px;">└ ${esc(sub.path)}</td>
                    <td>${countText(sub)}</td>
                    <td class="muted">${timeText(sub)}</td>
                    <td>${folderStatusHtml(sub)}</td>
                    <td>${folderButtonsHtml(sub.path, { canRemove: false })}</td>
                  </tr>`,
    )
    .join("");
}

function folderRowsHtml(folders) {
  if (!folders.length) return `<tr><td colspan="5" class="muted">등록된 문서 폴더가 없습니다.</td></tr>`;
  return folders
    .map(
      (folder) => `
                  <tr>
                    <td class="mono">${esc(folder.path)}${folder.isDefault ? ` <span class="pill pill-ok">기본</span>` : ""}<div class="muted">source: ${esc(folder.source)} · ${esc((folder.extensions ?? []).join(", "))}</div></td>
                    <td>${countText(folder)}</td>
                    <td class="muted">${timeText(folder)}</td>
                    <td>${folderStatusHtml(folder)}</td>
                    <td>${folderButtonsHtml(folder.path, { canRemove: true, canOpen: !folder.wildcard })}</td>
                  </tr>${subfolderRowsHtml(folder)}`,
    )
    .join("");
}

function bindFolderActions(root) {
  const form = document.getElementById("folder-add-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("folder-path-input");
    const trimmed = input.value.trim();
    if (!trimmed) {
      showToast("폴더 경로를 입력해 주세요.", "err");
      input.focus();
      return;
    }
    await withBusy(form.querySelector('button[type="submit"]'), () =>
      runAction("/api/folders", {
        body: JSON.stringify({ path: trimmed }),
        successMessage: "문서 폴더를 추가했습니다.",
        onSuccess: () => {
          input.value = "";
        },
      }),
    );
  });

  const ingestAllBtn = document.getElementById("ingest-all");
  ingestAllBtn?.addEventListener("click", () =>
    withBusy(ingestAllBtn, () =>
      runAction("/api/folders/ingest", { successMessage: (data) => ingestMessage(data, "전체 폴더 색인을 완료했습니다.") }),
    ),
  );

  root.querySelectorAll(".folder-ingest").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, () =>
        runAction("/api/folders/ingest", { body: JSON.stringify({ path: button.dataset.path }), successMessage: (data) => ingestMessage(data, "폴더 색인을 완료했습니다.") }),
      ),
    ),
  );

  root.querySelectorAll(".folder-open").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, async () => {
        try {
          await apiFetch("/api/folders/open", { method: "POST", body: JSON.stringify({ path: button.dataset.path }) });
        } catch (error) {
          // Event handlers have no caller to report to: the toast is the user-visible failure.
          showToast(error.message, "err");
        }
      }),
    ),
  );

  root.querySelectorAll(".folder-del").forEach((button) =>
    button.addEventListener("click", () =>
      withBusy(button, () =>
        runAction("/api/folders", { method: "DELETE", body: JSON.stringify({ path: button.dataset.path }), successMessage: "폴더를 제거했습니다." }),
      ),
    ),
  );
}

export async function renderFolders(root) {
  const folders = await apiFetch("/api/folders");

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">색인할 문서 폴더</div>
          <div class="muted">로컬 Markdown 문서 폴더를 등록하면 바뀐 문서만 gbrain에 주기적으로 색인됩니다. 경로 한 단계를 *로 쓰면 그 아래 폴더를 모두 색인합니다(예: D:/repo-worktree/*/docs).</div>
        </div>
        <button id="ingest-all" class="btn btn-sm" type="button" ${features.ingest ? "" : "disabled"}>전체 지금 색인</button>
      </div>
      ${features.ingest ? "" : unavailableNote("문서 색인(ingest)")}
      <form id="folder-add-form" class="row" style="margin-bottom:14px;">
        <input id="folder-path-input" class="input" style="flex:1;" placeholder="예: D:\\업무\\설계문서" />
        <button class="btn btn-primary" type="submit">폴더 추가</button>
      </form>
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr><th>폴더 경로</th><th>색인 건수</th><th>마지막 색인 시각</th><th>상태</th><th>작업</th></tr>
          </thead>
          <tbody>
            ${folderRowsHtml(folders)}
          </tbody>
        </table>
      </div>
    </div>
  `;

  bindFolderActions(root);
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (folders.some((folder) => folder.status === "indexing")) {
    pollTimer = setTimeout(() => {
      if (root.querySelector(".folder-ingest")) void renderCurrentView();
    }, 2000);
  }
}
