// Compose form for "Send feedback". Field order follows the writing order (type, title, body, screenshots, info to send, send).
// Send stays disabled until title and body are filled, and the reason is shown next to it. Ctrl+Enter also sends.

import { apiFetch, esc, productName, showToast, withBusy } from "../core.js";
import { t } from "../i18n.js";
import { segmentedHtml, toggleHtml } from "./set-rows.js";
import { bindImages, imagesPayload, imagesRowHtml } from "./feedback-images.js";

const TITLE_MAX = 120;
const BODY_MAX = 4000;
/** The character count only shows once a field passes this share of its limit. */
const COUNT_SHOWN_RATIO = 0.9;
const BODY_PLACEHOLDER = { bug: t("feedbackForm.bodyPlaceholderBug"), suggestion: t("feedbackForm.bodyPlaceholderSuggestion") };
/** One-line hint inside the body field when images can be attached. */
const PASTE_HINT = t("feedbackForm.pasteHint");
const bodyPlaceholder = (kind, canAttach) => (canAttach ? `${BODY_PLACEHOLDER[kind]}\n${PASTE_HINT}` : BODY_PLACEHOLDER[kind]);
const COUNTED_FIELDS = [["#fb-title", TITLE_MAX], ["#fb-body", BODY_MAX]];

/** Toggles that choose what is sent along. One row per item. `key` is the input value name. */
const OPTIONS = [
  { id: "fb-private", key: "isPrivate", label: t("feedbackForm.optPrivateLabel"), tip: t("feedbackForm.optPrivateTip") },
  { id: "fb-logs", key: "attachLogs", label: t("feedbackForm.optLogsLabel"), tip: t("feedbackForm.optLogsTip") },
  { id: "fb-system", key: "includeSystem", label: t("feedbackForm.optSystemLabel"), tip: t("feedbackForm.optSystemTip", { product: productName() }) },
];

/** Sender label: "name (id)". */
const senderLabel = ({ sender, senderId }) => (senderId.trim() ? `${sender.trim()} (${senderId.trim()})` : sender.trim());

function optionHtml({ id, key, label, tip }, input) {
  return `<div class="set-row fb-opt">
      <label class="set-label fb-opt-name" for="${id}" title="${esc(tip)}">${esc(label)}</label>
      ${toggleHtml(id, input[key], label)}
    </div>`;
}

function senderRowHtml(input) {
  return `<div class="set-row fb-who-row">
      <span class="set-label">${t("feedbackForm.sender")}</span>
      <div class="set-control fb-who">
        <span id="fb-who-view" class="fb-who-view"></span>
        <button id="fb-who-edit" class="fb-link" type="button">${t("feedbackForm.edit")}</button>
        <span id="fb-who-fields" class="fb-who-fields">
          <input id="fb-sender" class="input" type="text" maxlength="60" value="${esc(input.sender)}" placeholder="${esc(t("feedbackForm.namePlaceholder"))}" aria-label="${esc(t("feedbackForm.nameAria"))}" autocomplete="off">
          <input id="fb-sender-id" class="input" type="text" maxlength="60" value="${esc(input.senderId)}" placeholder="${esc(t("feedbackForm.idPlaceholder"))}" aria-label="${esc(t("feedbackForm.idAria"))}" autocomplete="off">
          <button id="fb-who-done" class="fb-link" type="button">${t("feedbackForm.done")}</button>
        </span>
        <label class="fb-anon"><input id="fb-anon" type="checkbox" ${input.anonymous ? "checked" : ""}>${t("feedbackForm.sendAnonymously")}</label>
      </div>
    </div>`;
}

export function formHtml(state) {
  const { input } = state;
  return `
    <form id="fb-form" class="card fb-form" aria-label="${esc(t("feedbackForm.formAria"))}" novalidate>
      <div class="fb-fields">
        ${segmentedHtml("fb-kind", [["bug", t("feedbackForm.kindBug")], ["suggestion", t("feedbackForm.kindSuggestion")]], input.kind, { label: t("feedbackForm.kindLabel") })}
        <div class="fb-field">
          <input id="fb-title" class="input fb-title" type="text" maxlength="${TITLE_MAX}" value="${esc(input.title)}" placeholder="${esc(t("feedbackForm.titlePlaceholder"))}" aria-label="${esc(t("feedbackForm.titleAria"))}" autocomplete="off">
          <span class="fb-count" hidden></span>
        </div>
        <div class="fb-field">
          <textarea id="fb-body" class="input fb-body" rows="4" maxlength="${BODY_MAX}" placeholder="${esc(bodyPlaceholder(input.kind, state.canAttachImages))}" aria-label="${esc(t("feedbackForm.bodyAria"))}">${esc(input.body)}</textarea>
          <span class="fb-count" hidden></span>
        </div>
        ${state.canAttachImages ? imagesRowHtml() : ""}
      </div>
      <div class="fb-options">
        ${OPTIONS.map((option) => optionHtml(option, input)).join("")}
        ${senderRowHtml(input)}
      </div>
      <div class="fb-foot">
        <button id="fb-preview" class="fb-link" type="button">${t("feedbackForm.previewContent")}</button>
        <span id="fb-note" class="fb-note-line" aria-live="polite"></span>
        <span class="fb-foot-actions">
          ${state.sent.length ? `<button id="fb-close" class="btn" type="button" title="Esc">${t("feedbackForm.close")}</button>` : ""}
          <button id="fb-send" class="btn btn-primary" type="button"></button>
        </span>
      </div>
    </form>`;
}

/** The first field not yet filled and why. Null when everything is filled. */
function firstMissing(input) {
  if (!input.title.trim()) return { field: "#fb-title", text: t("feedbackForm.missingTitle") };
  if (!input.body.trim()) return { field: "#fb-body", text: t("feedbackForm.missingBody") };
  if (!input.anonymous && !input.sender.trim()) return { field: "#fb-sender", text: t("feedbackForm.missingSender") };
  return null;
}

/**
 * Wires up the form. Called once each time the form is redrawn.
 * `onClose`: back to the list (only when feedback was already sent), `onPreview(input)`: preview what will be sent, `onSent(result)`: sending finished.
 */
export function bindForm(root, state, { onClose, onPreview, onSent }) {
  const form = root.querySelector("#fb-form");
  const q = (selector) => form.querySelector(selector);
  const body = q("#fb-body");
  const sendButton = q("#fb-send");
  const note = q("#fb-note");
  const sendText = state.canAttachImages ? t("feedbackForm.send") : t("feedbackForm.openIssuePage");
  let isSending = false;
  let isEditingSender = !state.input.sender.trim();

  const read = () => {
    state.input = {
      ...Object.fromEntries(OPTIONS.map(({ id, key }) => [key, q(`#${id}`).checked])),
      kind: q('input[name="fb-kind"]:checked')?.value ?? "bug",
      title: q("#fb-title").value,
      body: body.value,
      anonymous: q("#fb-anon").checked,
      sender: q("#fb-sender").value,
      senderId: q("#fb-sender-id").value,
    };
    return state.input;
  };

  const growBody = () => {
    body.style.height = "auto";
    body.style.height = `${Math.min(body.scrollHeight + 2, window.innerHeight * 0.5)}px`;
  };

  const syncCounts = () => {
    for (const [selector, max] of COUNTED_FIELDS) {
      const { value, parentElement } = q(selector);
      const count = parentElement.querySelector(".fb-count");
      count.hidden = value.length < max * COUNT_SHOWN_RATIO;
      if (!count.hidden) count.textContent = `${value.length}/${max}`;
    }
  };

  /** The name shows on one line; [Edit] (or no known name) opens the two fields. */
  const syncSender = (input) => {
    const isFieldsOpen = !input.anonymous && isEditingSender;
    q("#fb-who-fields").hidden = !isFieldsOpen;
    q("#fb-who-done").hidden = !input.sender.trim();
    q("#fb-who-view").hidden = isFieldsOpen;
    q("#fb-who-view").textContent = input.anonymous ? t("feedbackForm.anonymous") : senderLabel(input);
    q("#fb-who-edit").hidden = input.anonymous || isFieldsOpen;
  };

  const setNote = (text, isError = false) => {
    note.textContent = text;
    note.classList.toggle("is-err", isError);
  };

  const refresh = () => {
    const input = read();
    body.placeholder = bodyPlaceholder(input.kind, state.canAttachImages);
    growBody();
    syncCounts();
    syncSender(input);
    const missing = firstMissing(input);
    sendButton.disabled = Boolean(missing);
    setNote(missing?.text ?? "");
  };

  const send = async () => {
    if (isSending) return;
    const input = read();
    const missing = firstMissing(input);
    if (missing) {
      q(missing.field).focus();
      return;
    }
    const focused = document.activeElement;
    const imageCount = imagesPayload().length;
    isSending = true;
    form.inert = true;
    sendButton.disabled = true;
    sendButton.innerHTML = `<span class="fb-spin" aria-hidden="true"></span>${imageCount ? t("feedbackForm.uploadingImages", { count: imageCount }) : t("feedbackForm.sending")}`;
    setNote("");
    try {
      const result = await apiFetch("/api/feedback/send", { method: "POST", body: JSON.stringify({ ...input, images: imagesPayload() }) });
      await onSent(result);
    } catch (error) {
      // Keep what was written so it can be sent again.
      isSending = false;
      form.inert = false;
      sendButton.textContent = sendText;
      refresh();
      setNote(t("feedbackForm.sendFailed", { message: error.message }), true);
      showToast(error.message, "err");
      (focused?.isConnected ? focused : sendButton).focus();
    }
  };

  sendButton.textContent = sendText;
  if (state.canAttachImages) bindImages(form);
  form.addEventListener("input", refresh);
  form.addEventListener("change", refresh);
  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void send();
    } else if (event.key === "Enter" && event.target.id === "fb-title") {
      event.preventDefault();
      body.focus();
    } else if (event.key === "Escape" && onClose && !isSending) {
      event.preventDefault();
      onClose();
    }
  });
  sendButton.addEventListener("click", () => void send());
  q("#fb-close")?.addEventListener("click", () => onClose());
  q("#fb-preview").addEventListener("click", (event) =>
    withBusy(event.currentTarget, async () => {
      try {
        await onPreview(read());
      } catch (error) {
        showToast(error.message, "err");
      }
    }),
  );
  q("#fb-who-edit").addEventListener("click", () => {
    isEditingSender = true;
    refresh();
    q("#fb-sender").focus();
  });
  q("#fb-who-done").addEventListener("click", () => {
    isEditingSender = false;
    refresh();
    q("#fb-who-edit").focus();
  });
  refresh();
}
