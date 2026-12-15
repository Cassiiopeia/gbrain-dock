// First setup, "where it lives": the three folders this setup uses. Read only here; the copy of an existing brain goes to its own folder and the original stays.

import { esc } from "../core.js";
import { t } from "../i18n.js";

/** One line per folder: what it holds, and the path. `paths` = { brain, original } (original null when no brain is brought over). */
export function whereHtml(paths) {
  const rows = [[t("firstSetup.whereBrain"), paths.brain]];
  if (paths.original) rows.push([t("firstSetup.whereOriginal"), paths.original]);
  return `<div class="fs-paths">${rows.map(([label, path]) => `<div class="fs-path"><b>${esc(label)}</b><span class="mono" title="${esc(path)}">${esc(path)}</span></div>`).join("")}</div>`;
}
