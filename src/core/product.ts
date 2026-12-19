// The product's names, kept in one place. Renaming the product means changing this file and the "name" field of
// package.json; the build scripts and workflows read the names from here (scripts/product.ts).

/** Slug: folder names, autostart entry, marker comments in harness files, User-Agent. */
export const PRODUCT_NAME = "gbrain-dock";
/** Name people read: window title, tray and menu bar, app and dmg names, release names. */
export const DISPLAY_NAME = "GBrain-Dock";
/** Command-line name and executable base name (gbrain-dock.exe on Windows, gbrain-dock inside the macOS app bundle). */
export const CLI_NAME = "gbrain-dock";
/** Publisher: the company row of the Windows file properties. */
export const PUBLISHER = "Cassiiopeia";
/** One line about the product: the description row of the Windows file properties. */
export const SHORT_DESCRIPTION = "One memory for your AI coding tools";
/** Same text as LICENSE. */
export const COPYRIGHT = `Copyright (c) 2026 ${PUBLISHER} and ${DISPLAY_NAME} contributors`;
/** macOS bundle identifier and LaunchAgent label. */
export const BUNDLE_ID = "io.github.cassiiopeia.gbrain-dock";
/** GitHub owner/repo that publishes releases (update feed and download links). */
export const GITHUB_REPO = "Cassiiopeia/gbrain-dock";

/** Per-user state folder name under the home folder (~/.gbrain-dock). */
export const STATE_DIR_NAME = `.${PRODUCT_NAME}`;
/** Executable file name for a platform. */
export function exeName(platform: string = process.platform): string {
  return platform === "win32" ? `${CLI_NAME}.exe` : CLI_NAME;
}
