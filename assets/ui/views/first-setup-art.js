// Art slots of the first setup: a drawn picture when its file exists (light and dark), the line icon until then, so an empty slot never looks broken.

import { icon } from "../icons.js";

const ART_FOLDER = "/art/";

/** A slot for one piece of art (asset id as in the art list); `fallbackIcon` is the icon name shown while there is no drawing. */
export function artSlotHtml(assetId, fallbackIcon, { size = "xlarge", className = "fs-art" } = {}) {
  return `<span class="${className}" data-art="${assetId}" aria-hidden="true">${icon(fallbackIcon, { size })}</span>`;
}

/** Replaces the icon of every slot whose drawing loads; a missing file or a placeholder keeps the icon. */
export function mountArt(root) {
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  for (const slot of root.querySelectorAll("[data-art]")) {
    const url = `${ART_FOLDER}${slot.dataset.art}${isDark ? "-dark" : ""}.svg`;
    // A file that still says "placeholder" is not a drawing yet: the line icon stays
    void fetch(url).then((response) => (response.ok ? response.text() : "placeholder")).then((svg) => {
      if (svg.includes("placeholder") || !slot.isConnected) return;
      const picture = new Image();
      picture.alt = "";
      picture.onload = () => slot.replaceChildren(picture);
      picture.src = url;
    }).catch(() => {});
  }
}
