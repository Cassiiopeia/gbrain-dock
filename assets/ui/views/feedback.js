// Feedback screen: sent-feedback list below the header buttons; "Write new feedback" opens the form above the list.
// Sending from the form (feedback-form.js) goes out immediately and the form collapses. [Preview] shows what will be sent.
// The engine decides the route: direct send (create an issue) or open the new-issue page in the browser.

import { apiFetch, closeModal, copyText, esc, fmtTime, openModal, productName, showToast, takeProblemDraft, withBusy } from "../core.js";
import { icon } from "../icons.js";
import { rowHtml, sectionHtml } from "./set-rows.js";
import { clearImages, imagesPayload, imagesPreviewRow } from "./feedback-images.js";
import { bindForm, formHtml } from "./feedback-form.js";
import { t } from "../i18n.js";

/** Kept at module level so a draft survives leaving and returning to the screen. */
const state = {
  composing: false,
  input: { kind: "bug", title: "", body: "", attachLogs: true, includeSystem: true, anonymous: false, sender: "", senderId: "", isPrivate: true },
  defaultsLoaded: false,
  /** Screenshots can only be attached in builds that send directly. */
  canAttachImages: false,
  listUrl: "",
  sent: [],
  /** Issue number just sent directly: highlighted once in the list. */
  lastSentIid: null,
  /** Result of falling back to the browser page (not in the list, so shown once above it). */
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
  const isDirect = preview.delivery === "direct";
  const scope = preview.isPrivate ? t("feedback.scopePrivate") : t("feedback.scopePublic");
  const way = isDirect ? { text: t("feedback.wayDirect"), cls: "pill-ok" } : { text: t("feedback.wayBrowser"), cls: "pill-info" };
  const wayHelp = isDirect
    ? t("feedback.wayDirectHelp", { product: productName(), scope })
    : t("feedback.wayBrowserHelp", { privateNote: preview.isPrivate ? t("feedback.privateNote") : t("feedback.publicNote") });
  const logs = preview.attachLogs
    ? { text: t("feedback.logsZip"), cls: "pill-muted" }
    : { text: t("feedback.noAttach"), cls: "pill-muted" };
  const logsHelp = !preview.attachLogs ? "" : isDirect ? t("feedback.logsHelpDirect") : t("feedback.logsHelpBrowser");
  return [
    rowHtml({ label: t("feedback.rowTarget"), control: `<span class="set-value fb-target">${esc(preview.target)}</span>` }),
    rowHtml({ label: t("feedback.rowWay"), help: wayHelp, chip: way }),
    rowHtml({ label: t("feedback.rowSender"), control: `<span class="set-value fb-target">${esc(preview.sender)}</span>` }),
    rowHtml({ label: t("feedback.rowTitle"), control: `<span class="set-value fb-target">${esc(preview.title)}</span>` }),
    rowHtml({ label: t("feedback.rowCategory"), control: preview.labels.map((label) => `<span class="pill pill-muted">${esc(label)}</span>`).join("") }),
    rowHtml({ label: t("feedback.rowAttach"), help: logsHelp, chip: logs }),
    ...(preview.delivery === "direct" ? imagesPreviewRow() : []),
  ];
}

/** Guidance shown when direct sending was not possible and the browser page was used instead. */
function browserResultHtml(result) {
  const rows = [];
  if (result.reasonText) rows.push(rowHtml({ label: t("feedback.notSent"), help: t("feedback.notSentHelp", { reason: result.reasonText }), chip: { text: t("feedback.openedInstead"), cls: "pill-warn" } }));
  rows.push(
    rowHtml({
      label: result.isBrowserOpened ? t("feedback.pageOpened") : t("feedback.browserFailed"),
      help: result.isBrowserOpened ? t("feedback.pageOpenedHelp") : t("feedback.browserFailedHelp"),
      control: `<button class="btn btn-sm" type="button" data-url="${esc(result.url)}">${t("feedback.reopen")}</button>`,
    }),
  );
  if (result.zipPath) rows.push(rowHtml({ label: t("feedback.logZip"), help: t("feedback.logZipHelp"), extra: `<div class="set-help mono fb-path">${esc(result.zipPath)}</div>` }));
  if (result.zipError) rows.push(rowHtml({ label: t("feedback.logAttach"), help: result.zipError, chip: { text: t("feedback.none"), cls: "pill-warn" } }));
  if (result.imagesDropped) rows.push(rowHtml({ label: t("feedback.images"), help: t("feedback.imagesDroppedHelp"), chip: { text: t("feedback.imageCount", { count: result.imagesDropped }), cls: "pill-warn" } }));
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

function statusChip(item) {
  if (item.isWithdrawn) return { text: t("feedback.statusDeleted"), cls: "pill-muted" };
  return item.isPrivate ? { text: t("feedback.statusPrivate"), cls: "pill-info" } : { text: t("feedback.statusPublic"), cls: "pill-ok" };
}

/** One sent-feedback row: title and chip first, number/time/name as secondary text, actions as icon buttons. */
function sentRowHtml(item) {
  const chip = statusChip(item);
  const images = item.imageCount ? `<span class="pill pill-muted fb-sent-images" title="${t("feedback.imagesTitle", { count: item.imageCount })}">${icon("image", { size: 12 })}${item.imageCount}</span>` : "";
  const open = `<button class="btn btn-icon btn-xs" type="button" data-url="${esc(item.url)}" aria-label="${t("feedback.viewInTrackerAria", { iid: item.iid })}" title="${t("feedback.viewInTracker")}">${icon("external", { size: 15 })}</button>`;
  const remove = item.isWithdrawn ? "" : `<button class="btn btn-icon btn-xs" type="button" data-withdraw="${item.iid}" aria-label="${t("feedback.deleteAria", { iid: item.iid })}" title="${t("feedback.deleteTitle")}">${icon("trash", { size: 15 })}</button>`;
  return `<div class="set-row fb-sent-row">
      <div class="fb-sent-main">
        <span class="fb-sent-title" title="${esc(item.title)}">${esc(item.title)}</span>
        <span class="pill ${chip.cls}">${chip.text}</span>${images}
        <span class="muted fb-sent-meta">#${item.iid} · ${esc(fmtTime(item.sentAt))} · ${esc(item.sender)}</span>
      </div>
      <div class="set-control">${open}${remove}</div>
    </div>`;
}

function sentHtml() {
  const rows = state.sent.length ? state.sent.map(sentRowHtml) : [rowHtml({ label: t("feedback.noneSent") })];
  return sectionHtml({ title: t("feedback.sentTitle") }, rows);
}

const WITHDRAW_DONE = { deleted: t("feedback.withdrawDeleted"), emptied: t("feedback.withdrawEmptied") };

function confirmWithdraw(iid, onDone) {
  openModal({
    title: t("feedback.confirmDeleteTitle"),
    bodyHtml: `<p>${t("feedback.confirmDeleteBody", { iid: esc(iid) })}</p>`,
    footerButtons: [
      { label: t("feedback.cancel"), onClick: closeModal },
      {
        label: t("feedback.delete"),
        cls: "btn-danger",
        onClick: (event) =>
          withBusy(event.currentTarget, async () => {
            try {
              const { outcome } = await apiFetch("/api/feedback/withdraw", { method: "POST", body: JSON.stringify({ iid }) });
              closeModal();
              showToast(WITHDRAW_DONE[outcome], outcome === "deleted" ? "ok" : "info");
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
    holder.innerHTML = `${isOpen ? formHtml(state) : ""}${state.result ? browserResultHtml(state.result) : ""}${sentHtml()}`;
    if (isOpen) bindForm(holder, state, { onClose: state.sent.length ? closeForm : null, onPreview: openPreview, onSent });
    const actions = ctx.setActions(actionsHtml());
    bindOpenButtons(actions);
    actions.querySelector("#fb-write")?.addEventListener("click", () => {
      state.composing = true;
      state.result = null;
      paint("body");
    });
    bindOpenButtons(holder);
    for (const button of holder.querySelectorAll("button[data-withdraw]")) {
      button.addEventListener("click", () => confirmWithdraw(Number(button.dataset.withdraw), () => reload(true)));
    }
    if (state.lastSentIid !== null) {
      holder.querySelector(`button[data-withdraw="${state.lastSentIid}"]`)?.closest(".set-row")?.classList.add("fb-new");
      state.lastSentIid = null;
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
  /** Sending finished: notify, clear and collapse the form, and show the sent list. */
  const onSent = async (result) => {
    state.result = result.mode === "direct" ? null : result;
    if (result.mode === "direct") {
      state.lastSentIid = result.iid;
      if (result.imagesFailed?.length) showToast(t("feedback.sentImagesFailed", { names: result.imagesFailed.join(", ") }), "info");
      else showToast(t("feedback.sentOk", { iid: result.iid }));
    }
    clearImages();
    state.input = { ...state.input, title: "", body: "" };
    state.composing = false;
    await reload(true, "write");
  };
  // Read the git name/id and list address only on first open (so a field the user cleared is not refilled).
  if (!state.defaultsLoaded) {
    state.defaultsLoaded = true;
    try {
      const defaults = await apiFetch("/api/feedback/defaults");
      state.listUrl = defaults.listUrl;
      state.input.sender = defaults.sender;
      state.input.senderId = defaults.senderId;
      state.canAttachImages = defaults.canAttachImages === true;
    } catch {
      // Even if unreadable, it can be written with blank fields (anonymous).
    }
  }
  await loadSent();
  const problem = takeProblemDraft();
  if (problem) {
    // What the user already typed stays; the error is added under it.
    state.input = { ...state.input, kind: "bug", title: state.input.title || problem.title, body: [state.input.body, problem.body].filter(Boolean).join("\n\n") };
    state.composing = true;
  }
  paint(isComposing() ? "body" : null);
}
