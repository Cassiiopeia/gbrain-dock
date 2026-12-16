// One calm notice on the dashboard: AI tools an older version connected without asking.
// Per tool Keep (default) or Disconnect; nothing changes until Done. The engine shows it until answered, then never again.

import { apiFetch, esc, showToast, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";

/** Tool icon assets by harness id; tools without their own drawing use the generic harness icon. */
const TOOL_ICONS = { "claude-code": "toolClaudeCode", codex: "toolCodex", omp: "toolOmp", pi: "toolPi" };

const toolKey = (connection) => `${connection.harness}:${connection.target}`;

function rowHtml(connection) {
  const name = `legacy-${toolKey(connection)}`;
  return `
    <div class="legacy-row">
      <span class="legacy-icon" aria-hidden="true">${icon(TOOL_ICONS[connection.harness] ?? "harness")}</span>
      <span class="legacy-name">${esc(connection.label)}</span>
      <div class="segmented" role="radiogroup" aria-label="${esc(t("legacy.groupAria", { tool: connection.label }))}">
        <label class="seg"><input type="radio" name="${esc(name)}" value="keep" checked><span>${esc(t("legacy.keep"))}</span></label>
        <label class="seg"><input type="radio" name="${esc(name)}" value="disconnect" data-tool="${esc(toolKey(connection))}"><span>${esc(t("legacy.disconnect"))}</span></label>
      </div>
    </div>`;
}

function noticeHtml(connections) {
  return `
    <section class="legacy-notice" role="status">
      <div class="legacy-fold"><div class="legacy-inner">
        <strong class="legacy-title">${esc(t("legacy.title"))}</strong>
        <p class="legacy-body">${esc(t("legacy.body"))}</p>
        <div class="legacy-rows">${connections.map(rowHtml).join("")}</div>
        <div class="legacy-actions"><button class="btn btn-primary" type="button" data-legacy-done>${esc(t("legacy.done"))}</button></div>
      </div></div>
    </section>`;
}

/** Tools set to Disconnect in the form. */
function chosenToDisconnect(slot, connections) {
  const chosen = new Set([...slot.querySelectorAll('input[value="disconnect"]:checked')].map((input) => input.dataset.tool));
  return connections.filter((connection) => chosen.has(toolKey(connection))).map(({ harness, target }) => ({ harness, target }));
}

async function answer(slot, connections) {
  try {
    const { failed } = await apiFetch("/api/harnesses/legacy-notice/answer", { method: "POST", body: JSON.stringify({ disconnect: chosenToDisconnect(slot, connections) }) });
    if (failed.length) return showToast(t("legacy.failed", { tools: failed.join(", ") }), "err");
    // Closes by folding its height; the page below moves up with it
    const notice = slot.querySelector(".legacy-notice");
    notice.classList.add("is-closing");
    notice.addEventListener("transitionend", () => (slot.innerHTML = ""), { once: true });
    showToast(t("legacy.saved"));
  } catch (error) {
    // Event handlers have no caller to report to: the toast is the user-visible failure.
    showToast(error.message, "err");
  }
}

/** Fills `slot` while the notice is pending; draws nothing otherwise (also when the engine cannot answer). */
export async function mountLegacyNotice(slot, signal) {
  if (!slot) return;
  const notice = await apiFetch("/api/harnesses/legacy-notice", { signal }).catch(() => null);
  if (!notice?.isPending || signal?.aborted || !slot.isConnected) return;
  slot.innerHTML = noticeHtml(notice.connections);
  const done = slot.querySelector("[data-legacy-done]");
  done.addEventListener("click", () => withBusy(done, () => answer(slot, notice.connections)));
}
