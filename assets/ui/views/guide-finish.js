// The end of a way through the first-run guide: one test search in the store just set up, then where to go next.

import { apiFetch, esc } from "../core.js";
import { t } from "../i18n.js";
import { artSlotHtml, mountArt } from "./first-setup-art.js";

/** The local gbrain server must be up to answer a search; a freshly created store may not have it running yet. */
async function wakeLocalStore() {
  const status = await apiFetch("/api/status");
  if (status.serverState === "stopped" || status.isServerReachedOnly) await apiFetch("/api/server/control", { method: "POST", body: JSON.stringify({ action: "start" }) });
}

function resultHtml(found) {
  if (found.failed.length) return found.failed.map((item) => `<p class="guide-error" role="alert">${esc(t("guide.testFailed", { error: item.error }))}</p>`).join("");
  if (!found.hits.length) return `<p class="guide-ok">${t("guide.testEmpty")}</p>`;
  const rows = found.hits.slice(0, 3).map((hit) => `<li><strong>${esc(hit.title)}</strong><span class="muted">${esc(hit.snippet || hit.hint)}</span></li>`);
  return `<p class="guide-ok">${t("guide.testFound", { count: found.hits.length })}</p><ul class="guide-hits">${rows.join("")}</ul>`;
}

/**
 * `target`: "local" or the id of a team store (null: none to test). `offerLocal`: ask whether to keep a store of one's
 * own as well. actions: { alsoLocal(), close(view) }.
 */
export function mountFinish(body, { target, offerLocal, actions }) {
  body.innerHTML = `<div class="guide-finish">
    ${artSlotHtml("done", "statusOk", { className: "fs-art guide-done" })}
    <h3>${t("guide.doneTitle")}</h3>
    ${target ? `<form class="guide-form" role="search">
      <p class="muted">${t(target === "local" ? "guide.testLocal" : "guide.testTeam")}</p>
      <div class="mem-search-row"><input class="input" type="search" data-q aria-label="${t("guide.testLabel")}" placeholder="${t("guide.testLabel")}"><button class="btn" type="submit">${t("guide.testButton")}</button></div>
      <div data-result aria-live="polite"></div>
    </form>` : ""}
    ${offerLocal ? `<div class="guide-offer"><strong>${t("guide.alsoLocal")}</strong><p class="muted">${t("guide.alsoLocalHelp")}</p></div>` : ""}
    <div class="guide-actions">
      ${offerLocal
        ? `<button class="btn" type="button" data-also>${t("guide.alsoLocalYes")}</button><button class="btn btn-primary" type="button" data-close="brains">${t("guide.alsoLocalNo")}</button>`
        : `<button class="btn btn-primary" type="button" data-close="dashboard">${t("guide.toDashboard")}</button>`}
    </div></div>`;
  mountArt(body);
  body.onclick = (event) => {
    if (event.target.closest("[data-also]")) return actions.alsoLocal();
    const close = event.target.closest("[data-close]");
    if (close) actions.close(close.dataset.close);
  };
  let revision = 0;
  const out = body.querySelector("[data-result]");
  body.querySelector("[data-q]")?.addEventListener("input", () => {
    revision++;
    out.replaceChildren();
    body.querySelector("form button").disabled = false;
  });
  body.querySelector("form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    const mine = ++revision;
    button.disabled = true;
    out.innerHTML = `<p class="muted" role="status">${t("guide.testing")}</p>`;
    let html;
    try {
      if (target === "local") await wakeLocalStore();
      if (mine !== revision || !body.isConnected) return;
      const q = form.querySelector("[data-q]").value.trim() || t("guide.testWord");
      html = resultHtml(await apiFetch(`/api/brains/search?${new URLSearchParams({ q, brains: target })}`));
    } catch (error) {
      html = `<p class="guide-error" role="alert">${esc(t("guide.testFailed", { error: error.message }))}</p>`;
    }
    if (mine !== revision || !body.isConnected) return;
    button.disabled = false;
    out.innerHTML = html;
  });
}
