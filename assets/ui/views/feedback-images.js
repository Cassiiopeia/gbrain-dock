// Screenshots for the feedback form: picked, pasted or dropped, checked by their first bytes, shown as thumbnails.
// The engine re-checks with the same rules (this side only reports problems right away).

import { icon } from "../icons.js";
import { esc, fmtBytes, showToast } from "../core.js";
import { t } from "../i18n.js";
import { rowHtml } from "./set-rows.js";

const MAX_IMAGES = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const ascii = (bytes, at, text) => [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));
const SIGNATURES = [
  ["image/png", (b) => b[0] === 0x89 && ascii(b, 1, "PNG\r\n")],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/gif", (b) => ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")],
  ["image/webp", (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")],
];

/** Attached images: { name, size, data (base64), url (data URL for the thumbnail) }. Kept when leaving and returning to the view. */
const attached = [];

export const clearImages = () => attached.splice(0);
export const imagesPayload = () => attached.map(({ name, data }) => ({ name, data }));

const dropHint = () =>
  attached.length
    ? t("feedbackImages.countHint", { count: attached.length, max: MAX_IMAGES })
    : t("feedbackImages.dropHint", { max: MAX_IMAGES });

/** One-line screenshot row with the thumbnail strip below it. The whole row is the drop target. */
export function imagesRowHtml() {
  return `<div id="fb-images-row" class="fb-drop" title="${t("feedbackImages.limitsTitle", { mb: MAX_BYTES / 1024 / 1024 })}">
      <button id="fb-add-image" class="btn btn-sm" type="button">${t("feedbackImages.addImage")}</button>
      <span id="fb-image-hint" class="fb-drop-hint">${dropHint()}</span>
      <input id="fb-image-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
    </div>
    <div id="fb-thumbs" class="fb-thumbs">${thumbsHtml()}</div>`;
}

function thumbsHtml() {
  return attached
    .map(
      (image, index) => `<figure class="fb-thumb" title="${esc(image.name)} · ${fmtBytes(image.size)}">
        <img src="${image.url}" alt="${esc(image.name)}">
        <button class="fb-thumb-x" type="button" data-remove="${index}" aria-label="${esc(t("feedbackImages.removeAria", { name: image.name }))}">${icon("close", { size: "small" })}</button>
      </figure>`,
    )
    .join("");
}

/** "Images" row of the preview step: names and sizes of the files to save locally. */
export function imagesPreviewRow() {
  if (!attached.length) return [];
  const list = `<ul class="set-help fb-image-list">${attached.map((image) => `<li>${esc(image.name)} · ${fmtBytes(image.size)}</li>`).join("")}</ul>`;
  return [rowHtml({ label: t("feedbackImages.previewLabel"), chip: { text: t("feedbackImages.previewCount", { count: attached.length }), cls: "pill-muted" }, extra: list })];
}

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Adds the file to the list if acceptable, otherwise reports why in one line. */
async function addFile(file) {
  if (attached.length >= MAX_IMAGES) return showToast(t("feedbackImages.tooMany", { max: MAX_IMAGES }), "err");
  if (file.size > MAX_BYTES) return showToast(t("feedbackImages.tooLarge", { name: file.name, mb: MAX_BYTES / 1024 / 1024 }), "err");
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const type = SIGNATURES.find(([, matches]) => matches(head))?.[0];
  if (!type) return showToast(t("feedbackImages.badType", { name: file.name }), "err");
  try {
    const data = await readAsBase64(file);
    attached.push({ name: file.name || "image", size: file.size, data, url: `data:${type};base64,${data}` });
  } catch {
    showToast(t("feedbackImages.readFailed", { name: file.name }), "err");
  }
}

/** Wires picking, pasting and dropping to the form. Call once each time the form is redrawn. */
export function bindImages(form) {
  const thumbs = form.querySelector("#fb-thumbs");
  const input = form.querySelector("#fb-image-input");
  const row = form.querySelector("#fb-images-row");
  const hint = form.querySelector("#fb-image-hint");
  const repaint = () => {
    thumbs.innerHTML = thumbsHtml();
    hint.textContent = dropHint();
  };
  const addAll = async (files) => {
    for (const file of files) await addFile(file);
    repaint();
  };
  const imagesOf = (files) => [...files].filter((file) => file.type.startsWith("image/"));
  const hasFiles = (event) => event.dataTransfer?.types.includes("Files");

  form.querySelector("#fb-add-image").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    await addAll(input.files);
    input.value = "";
  });
  thumbs.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-remove]");
    if (!button) return;
    attached.splice(Number(button.dataset.remove), 1);
    repaint();
  });
  form.addEventListener("paste", (event) => {
    const files = imagesOf(event.clipboardData?.files ?? []);
    if (!files.length) return;
    event.preventDefault();
    void addAll(files);
  });
  form.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    row.classList.add("is-dragging");
  });
  form.addEventListener("dragleave", (event) => {
    if (!form.contains(event.relatedTarget)) row.classList.remove("is-dragging");
  });
  form.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    row.classList.remove("is-dragging");
    void addAll([...event.dataTransfer.files]);
  });
}
