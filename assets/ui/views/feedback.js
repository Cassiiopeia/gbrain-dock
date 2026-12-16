// GitHub opens a draft. Only the person using the browser can publish it.
import { apiFetch, closeModal, copyText, esc, fmtTime, openModal, showToast, takeProblemDraft, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { rowHtml, sectionHtml } from "./set-rows.js";
import { clearImages, imagesPayload, imagesPreviewRow } from "./feedback-images.js";
import { bindForm, formHtml } from "./feedback-form.js";
import { t } from "../i18n.js";

/** Kept at module level so a draft survives leaving and returning to the screen. */
const state = {
  composing: false,
  input: { kind: "bug", title: "", body: "", attachLogs: true, includeSystem: true, anonymous: false, sender: "" },
  defaultsLoaded: false,
  canAttachImages: false,
  listUrl: "",
  sent: [],
  result: null,
};

/** The form opens with "Write new feedback"; with nothing sent yet it starts open. */
const isComposing = () => state.composing || !state.sent.length;

/** Buttons in the page header (next to refresh). No "write" button while the form is open; with a draft it says "continue". */
function actionsHtml() {
  const list = state.listUrl ? `<button class="btn btn-sm" type="button" data-url="${esc(state.listUrl)}">${t("feedback.viewList")}</button>` : "";
  const hasDraft = Boolean(state.input.title.trim() || state.input.body.trim());
  const write = isComposing() ? "" : `<button id="fb-write" class="btn btn-sm btn-primary" type="button">${hasDraft ? t("feedback.continueWriting") : t("feedback.writeNew")}</button>`;
  return `${list}${write}`;
}

function deliveryRows(preview) {
  const way = { text: t("feedback.wayBrowser"), cls: "pill-info" };
  const wayHelp = t("feedbackForm.publicNotice");
  const logs = preview.attachLogs
    ? { text: t("feedback.logsZip"), cls: "pill-muted" }
    : { text: t("feedback.noAttach"), cls: "pill-muted" };
  const logsHelp = !preview.attachLogs ? "" : t("feedback.logsHelpBrowser");
  return [
    rowHtml({ label: t("feedback.rowTarget"), control: `<span class="set-value fb-target">${esc(preview.target)}</span>` }),
    rowHtml({ label: t("feedback.rowWay"), help: wayHelp, chip: way }),
    rowHtml({ label: t("feedback.rowSender"), control: `<span class="set-value fb-target">${esc(preview.sender)}</span>` }),
    rowHtml({ label: t("feedback.rowTitle"), control: `<span class="set-value fb-target">${esc(preview.title)}</span>` }),
    rowHtml({ label: t("feedback.rowCategory"), control: preview.labels.map((label) => `<span class="pill pill-muted">${esc(label)}</span>`).join("") }),
    rowHtml({ label: t("feedback.rowAttach"), help: logsHelp, chip: logs }),
    ...imagesPreviewRow(),
  ];
}

/** The browser can fail to open even after the files were prepared. */
function browserResultHtml(result) {
  const rows = [];
  rows.push(
    rowHtml({
      label: result.isBrowserOpened ? t("feedback.pageOpened") : t("feedback.browserFailed"),
      help: result.isBrowserOpened ? t("feedback.pageOpenedHelp") : t("feedback.browserFailedHelp"),
      control: `<button class="btn btn-sm" type="button" data-url="${esc(result.url)}">${t("feedback.reopen")}</button>`,
    }),
  );
  if (result.zipPath) rows.push(rowHtml({ label: t("feedback.logZip"), help: t("feedback.logZipHelp"), extra: `<div class="set-help mono fb-path">${esc(result.zipPath)}</div>` }));
  if (result.zipError) rows.push(rowHtml({ label: t("feedback.logAttach"), help: result.zipError, chip: { text: t("feedback.none"), cls: "pill-warn" } }));
  if (result.imagesFailed.length) rows.push(rowHtml({ label: t("feedback.images"), help: t("feedback.imagesDroppedHelp"), chip: { text: t("feedback.imageCount", { count: result.imagesFailed.length }), cls: "pill-warn" } }));
  if (result.isShortened) rows.push(rowHtml({ label: t("feedback.body"), help: t("feedback.shortenedHelp"), chip: { text: t("feedback.shortened"), cls: "pill-muted" } }));
  return sectionHtml({ title: t("feedback.continueInBrowser") }, rows);
}

/** Buttons with data-url open that address in the default browser when clicked. */
function bindOpenButtons(root) {
  for (const button of root.querySelectorAll("button[data-url]")) {
    button.addEventListener("click", async () => {
      try {
        const { opened } = await apiFetch("/api/feedback/open", { method: "POST", body: JSON.stringify({ url: button.dataset.url }) });
        if (!opened) {
          await copyText(button.dataset.url);
          showToast(t("feedback.copiedUrl"), "info");
        }
      } catch (error) {
        showToast(error.message, "err");
      }
    });
  }
}

/** Local history has a record id, never a GitHub issue number. */
function sentRowHtml(item) {
  const count = item.imagePaths.length;
  const images = count ? `<span class="pill pill-muted fb-sent-images">${icon("image", { size: 12 })}${count}</span>` : "";
  const open = `<button class="btn btn-icon btn-xs" type="button" data-url="${esc(item.url)}" aria-label="${esc(t("feedback.viewInTrackerAria", { title: item.title }))}" title="${t("feedback.viewInTracker")}">${icon("external", { size: 15 })}</button>`;
  const remove = `<button class="btn btn-icon btn-xs" type="button" data-forget="${esc(item.id)}" aria-label="${esc(t("feedback.deleteAria", { title: item.title }))}" title="${t("feedback.deleteTitle")}">${icon("trash", { size: 15 })}</button>`;
  return `<div class="set-row fb-sent-row">
      <div class="fb-sent-main">
        <span class="fb-sent-title" title="${esc(item.title)}">${esc(item.title)}</span>
        ${images}
        <span class="muted fb-sent-meta">${esc(fmtTime(item.sentAt))} · ${esc(item.sender)}</span>
      </div>
      <div class="set-control">${open}${remove}</div>
    </div>`;
}

function sentHtml() {
  const rows = state.sent.length ? state.sent.map(sentRowHtml) : [rowHtml({ label: t("feedback.noneSent") })];
  return sectionHtml({ title: t("feedback.sentTitle") }, rows);
}

function confirmForget(item, onDone) {
  openModal({
    title: t("feedback.confirmDeleteTitle"),
    bodyHtml: `<p>${esc(t("feedback.confirmDeleteBody", { title: item.title }))}</p>`,
    footerButtons: [
      { label: t("feedback.cancel"), onClick: closeModal },
      {
        label: t("feedback.delete"),
        cls: "btn-danger",
        onClick: (event) =>
          withBusy(event.currentTarget, async () => {
            try {
              await apiFetch("/api/feedback/forget", { method: "POST", body: JSON.stringify({ id: item.id }) });
              if (state.result?.url === item.url) state.result = null;
              closeModal();
              showToast(t("feedback.withdrawDeleted"), "ok");
              await onDone();
            } catch (error) {
              showToast(error.message, "err");
            }
          }),
      },
    ],
  });
}

async function loadSent() {
  try {
    ({ items: state.sent } = await apiFetch("/api/feedback/sent"));
  } catch {
    // Writing feedback still works when the list cannot be read.
    state.sent = [];
  }
}

/** [Preview]: shows the content that will actually be sent (after masking) in a modal. The form stays as is. */
async function openPreview(input) {
  const preview = await apiFetch("/api/feedback/preview", { method: "POST", body: JSON.stringify({ ...input, images: imagesPayload() }) });
  const note = preview.isShortened ? `<div class="sum-banner">${t("feedback.previewShortened")}</div>` : "";
  openModal({
    title: t("feedback.previewTitle"),
    bodyHtml: `<div class="card set-card">${deliveryRows(preview).join("")}</div>${note}<div class="card"><pre class="fb-preview" aria-label="${t("feedback.previewBodyAria")}">${esc(preview.description)}</pre></div>`,
    footerButtons: [{ label: t("feedback.close"), onClick: closeModal }],
  });
}

export async function renderFeedback(root, ctx) {
  const isDrawn = ctx.frame(`<div id="fb-root"></div>`);
  // Refresh does not clear a draft.
  if (!isDrawn) return;
  const holder = root.querySelector("#fb-root");
  /** `focus`: where to put focus after drawing ("body": the content field, "write": the header write button). */
  const paint = (focus = null) => {
    const isOpen = isComposing();
    holder.innerHTML = `${state.result ? browserResultHtml(state.result) : ""}${isOpen ? formHtml(state) : ""}${sentHtml()}`;
    if (isOpen) bindForm(holder, state, { onClose: state.sent.length ? closeForm : null, onPreview: openPreview, onSent });
    const actions = ctx.setActions(actionsHtml());
    bindOpenButtons(actions);
    actions.querySelector("#fb-write")?.addEventListener("click", () => {
      state.composing = true;
      state.result = null;
      paint("body");
    });
    bindOpenButtons(holder);
    for (const button of holder.querySelectorAll("button[data-forget]")) {
      button.addEventListener("click", () => {
        const report = state.sent.find((entry) => entry.id === button.dataset.forget);
        if (report) confirmForget(report, () => reload(true));
      });
    }
    if (focus === "body") holder.querySelector("#fb-body")?.focus();
    else if (focus === "write") actions.querySelector("#fb-write")?.focus();
  };
  const reload = async (isListChanged = false, focus = null) => {
    if (isListChanged) await loadSent();
    paint(focus);
    window.scrollTo(0, 0);
  };
  const closeForm = () => {
    state.composing = false;
    paint("write");
  };
  const onSent = async (result) => {
    state.result = result;
    // Keep the original available through Continue writing if GitHub received only part of it.
    if (result.isBrowserOpened && !result.isShortened && !result.imagesFailed.length && !result.zipError) {
      clearImages();
      state.input = { ...state.input, title: "", body: "" };
    }
    state.composing = false;
    await reload(true, "write");
  };
  // Read the git name and list address only on first open (so a field the user cleared is not refilled).
  if (!state.defaultsLoaded) {
    state.defaultsLoaded = true;
    try {
      const defaults = await apiFetch("/api/feedback/defaults");
      state.listUrl = defaults.listUrl;
      state.input.sender = defaults.sender;
      state.canAttachImages = defaults.canAttachImages === true;
    } catch {
      // Even if unreadable, it can be written with blank fields (anonymous).
    }
  }
  await loadSent();
  if (!ctx.alive) return;
  const problem = takeProblemDraft();
  if (problem) {
    // What the user already typed stays; the error is added under it.
    state.input = { ...state.input, kind: "bug", title: state.input.title || problem.title, body: [state.input.body, problem.body].filter(Boolean).join("\n\n") };
    state.composing = true;
  }
  paint(isComposing() ? "body" : null);
}
