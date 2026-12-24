// Shared pieces of the settings look: a small section title, one rounded card, rows split by thin lines
// (bold name and a muted one-line description on the left, the control on the right).

import { esc } from "../core.js";
import { icon as iconSvg } from "../icons.js";
import { CONCEPTS, conceptTagHtml } from "./concepts.js";

/** Section: title (with the concept tag when there is one) above one card of rows. `rows` are rowHtml results. */
export function sectionHtml({ title, concept, id = "", about = "" }, rows) {
  const head = concept ? `${conceptTagHtml(concept)}${title && title !== CONCEPTS[concept].name ? esc(title) : ""}` : esc(title);
  return `
    <section class="set-section ${concept ? `concept-${concept}` : ""}" ${id ? `id="${esc(id)}" tabindex="-1"` : ""}>
      <h3 class="set-heading">${head}${about ? `<span class="set-about">${esc(about)}</span>` : ""}</h3>
      <div class="card set-card">${rows.join("")}</div>
    </section>`;
}

/** One row. `icon` is a name from icons.js (settings screens), `control` is ready HTML, `chip` is { text, cls }, `extra` is HTML under the row. */
export function rowHtml({ label, help = "", control = "", chip = null, extra = "", forId = "", icon = "" }) {
  const name = forId ? `<label for="${esc(forId)}" class="set-label">${esc(label)}</label>` : `<div class="set-label">${esc(label)}</div>`;
  const text = `<div class="set-text">
        <div class="set-name">${name}${chip ? `<span class="pill ${esc(chip.cls ?? "pill-muted")}">${esc(chip.text)}</span>` : ""}</div>
        ${help ? `<div class="set-help">${esc(help)}</div>` : ""}
        ${extra}
      </div>`;
  return `
    <div class="set-row">
      ${icon ? `<div class="set-lead"><span class="set-icon">${iconSvg(icon, { size: "large" })}</span>${text}</div>` : text}
      ${control ? `<div class="set-control">${control}</div>` : ""}
    </div>`;
}

export function toggleHtml(id, isOn, label, { disabled = false } = {}) {
  return `<label class="switch"><input id="${esc(id)}" type="checkbox" ${isOn ? "checked" : ""} ${disabled ? "disabled" : ""} aria-label="${esc(label)}"></label>`;
}

/** Radio group for two or three choices. `options`: [[value, text]]. `label` names the group for screen readers. */
export function segmentedHtml(name, options, current, { disabled = false, label = "" } = {}) {
  return `<div class="segmented" role="radiogroup"${label ? ` aria-label="${esc(label)}"` : ""}>${options.map(([value, text]) => `<label class="seg"><input type="radio" name="${esc(name)}" value="${esc(value)}" ${value === current ? "checked" : ""} ${disabled ? "disabled" : ""}><span>${esc(text)}</span></label>`).join("")}</div>`;
}

export function detailsHtml(summary, bodyHtml) {
  return `<details class="set-more"><summary class="muted">${esc(summary)}</summary>${bodyHtml}</details>`;
}

/** The small parts every settings card is made of. */
export const button = (id, text, isPrimary = false, isDisabled = false) => `<button id="${id}" class="btn btn-sm ${isPrimary ? "btn-primary" : ""}" type="button"${isDisabled ? " disabled" : ""}>${esc(text)}</button>`;
export const note = (html) => `<div class="set-row"><div class="set-text">${html}</div></div>`;
export const actions = (...items) => `<div class="set-row set-row-end">${items.join("")}</div>`;
