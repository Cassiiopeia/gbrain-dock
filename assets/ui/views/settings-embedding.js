// Settings, "Search by meaning": the choice card with an Apply button. Applying on a store that exists changes the search
// model in the background; this section follows it until it ends and says what search does meanwhile.

import { confirmAction } from "./server-shared.js";
import { apiFetch, estimateIndexText, esc, showToast } from "../core.js";
import { t } from "../i18n.js";
import { applyEmbeddingEvent, changeLine, checkedSelection, embeddingChoiceHtml, loadEmbeddingChoice, saveEmbeddingChoice, startingSelection } from "./embedding-choice.js";
import { sectionHtml } from "./set-rows.js";

const CHANGE_POLL_MILLISECONDS = 1500;

/** A failed undo of a model change, with memories saved since: the person says which brain stays. */
function cutChoiceHtml(view) {
  if (!view.isCutChoiceWaiting) return "";
  return `<div class="set-row" data-embedding-cut><div class="set-text"><div class="set-label">${t("embedding.cut.title")}</div><div class="set-help">${t("embedding.cut.body")}</div></div></div>
    <div class="set-row set-row-end"><button class="btn btn-sm" type="button" data-embedding-cut-choice="restore">${t("embedding.cut.restore")}</button><button class="btn btn-primary btn-sm" type="button" data-embedding-cut-choice="keep">${t("embedding.cut.keep")}</button></div>`;
}

/** The section as a whole card; `view` comes from GET /api/setup/embedding. */
export function embeddingSectionHtml(view, selection) {
  const line = changeLine(view.change);
  const status = `<p class="emb-status ${line?.isError ? "is-error" : "muted"}" data-embedding-status role="status" ${line ? "" : "hidden"}>${line ? esc(line.text) : ""}</p>`;
  const body = `<div class="set-row emb-row"><div class="set-text">${embeddingChoiceHtml(view, selection)}${status}</div></div>
    <div class="set-row set-row-end"><button class="btn btn-sm" type="button" data-embedding-stop hidden>${t("embedding.stop")}</button><button class="btn btn-primary btn-sm" type="button" data-embedding-apply ${line?.isRunning ? "disabled" : ""}>${t("embedding.save")}</button></div>`;
  return sectionHtml({ title: t("embedding.title"), about: t("embedding.about"), id: "set-sec-embedding" }, [cutChoiceHtml(view), body]);
}

function showLine(root, change) {
  const line = changeLine(change);
  const status = root.querySelector("[data-embedding-status]");
  status.hidden = !line;
  status.textContent = line?.text ?? "";
  status.classList.toggle("is-error", Boolean(line?.isError));
  status.classList.toggle("muted", !line?.isError);
  root.querySelector("[data-embedding-apply]").disabled = Boolean(line?.isRunning);
  root.querySelector("[data-embedding-stop]").hidden = !line?.isRunning;
  root.querySelector("[data-embedding-apply]").textContent = t(line?.isError ? "embedding.retry" : "embedding.save");
  return line;
}

/** Asks again until the change ends or the screen is left. */
async function followChange(root, ctx) {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, CHANGE_POLL_MILLISECONDS));
    if (!ctx.alive || !root.isConnected) return;
    let view;
    try {
      view = await loadEmbeddingChoice();
    } catch {
      // The server is stopped while the model changes, so a single poll can fail: keep asking
      continue;
    }
    if (!showLine(root, view.change)?.isRunning) return;
  }
}

/** Fills `host` with the section and binds it. */
export function mountEmbeddingSection(host, view, ctx) {
  if (view.canChange === false) {
    host.innerHTML = sectionHtml({ title: t("embedding.title"), id: "set-sec-embedding" }, [esc(t("embedding.owner"))]);
    return;
  }
  const selection = startingSelection(view);
  host.innerHTML = embeddingSectionHtml(view, selection);
  host.onchange = (event) => void applyEmbeddingEvent(event, host, selection);
  host.oninput = (event) => void (event.target.matches("[data-embedding-url]") && applyEmbeddingEvent(event, host, selection));
  for (const button of host.querySelectorAll("[data-embedding-cut-choice]")) {
    button.onclick = () => saveEmbeddingChoice({ cutChange: button.dataset.embeddingCutChoice }).then(() => {
      for (const row of host.querySelectorAll("[data-embedding-cut], [data-embedding-cut-choice]")) (row.closest(".set-row") ?? row).hidden = true;
      showToast(t("settings.saved"));
    }).catch((error) => showToast(error.message, "err"));
  }
  host.querySelector("[data-embedding-stop]").onclick = () => saveEmbeddingChoice({ cancel: true }).catch((err) => showToast(err.message, "err"));
  if (showLine(host, view.change)?.isRunning) void followChange(host, ctx);
  host.querySelector("[data-embedding-apply]").addEventListener("click", async (event) => {
    const checked = checkedSelection(selection);
    if (checked.error) return showToast(checked.error, "err");
    const button = event.currentTarget;
    const apply = async () => {
      button.disabled = true;
      try {
        const { change } = await saveEmbeddingChoice(checked.value);
        const line = showLine(host, change);
        if (line?.isRunning) void followChange(host, ctx);
        else showToast(t("settings.saved"));
      } catch (error) {
        button.disabled = false;
        showToast(error.message, "err");
      }
    };
    if (!view.hasBrain || checked.value.source === "none") return apply();
    const folders = await apiFetch("/api/folders").catch(() => []);
    if (!host.isConnected) return;
    const count = Array.isArray(folders) ? folders.reduce((n, f) => n + (f.docCount ?? 0), 0) : 0;
    confirmAction({ title: t("embedding.title"), text: [t("embedding.changeNote"), estimateIndexText(count)].filter(Boolean).join(" "), label: t("embedding.save"), run: apply });
  });
}
