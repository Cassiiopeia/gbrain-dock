// One-time tray balloons. Windows 11 puts a new tray icon in the hidden overflow (the ^ next to the clock), so the
// first start says where the icon is and what its colours mean, and the first close of the management window says
// that gbrain-dock keeps running there. Each balloon is shown once per state folder (tray-hints.json).

import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import type { TrayHandle } from "./tray.ts";
import { markTrayHint, readTrayHints, readWindowRecord, type TrayHints } from "./window/state.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { m } from "../core/i18n.ts";

export const FIRST_RUN_HINT = {
  get title() {
    return m("tray-hints.01", { product: DISPLAY_NAME });
  },
  get text() {
    return m("tray-hints.02");
  },
};
export const WINDOW_CLOSED_HINT = {
  get title() {
    return m("tray-hints.03");
  },
  get text() {
    return m("tray-hints.04", { product: DISPLAY_NAME });
  },
};

export function trayHints(ctx: Ctx, tray: Pick<TrayHandle, "notify">, log: (message: string) => void) {
  const show = (hint: keyof TrayHints, balloon: { title: string; text: string }) => {
    try {
      markTrayHint(ctx, hint, ctx.now());
      tray.notify?.(balloon.title, balloon.text);
      log(`tray balloon shown: ${hint}`);
    } catch (error) {
      // Not recorded means it may show again next time; that is better than never showing it.
      log(`tray balloon ${hint} not recorded: ${errorMessage(error)}`);
    }
  };
  return {
    firstRun() {
      if (!readTrayHints(ctx).firstRunShownAt) show("firstRunShownAt", FIRST_RUN_HINT);
    },
    /** Called on each tray refresh: shows the close hint once, after the first window close. */
    windowClosed() {
      if (readTrayHints(ctx).windowClosedShownAt) return;
      if (readWindowRecord(ctx)?.closedAt) show("windowClosedShownAt", WINDOW_CLOSED_HINT);
    },
  };
}
