// One-time tray balloons. Windows 11 puts a new tray icon in the hidden overflow (the ^ next to the clock), so the
// first start says where the icon is and what its colours mean, and the first close of the management window says
// that gbrain-dock keeps running there. Each balloon is shown once per state folder (tray-hints.json).

import type { Ctx } from "../core/context.ts";
import { errorMessage } from "../core/errors.ts";
import type { TrayHandle } from "./tray.ts";
import { markTrayHint, readTrayHints, readWindowRecord, type TrayHints } from "./window/state.ts";
import { DISPLAY_NAME } from "../core/product.ts";

export const FIRST_RUN_HINT = {
  title: `${DISPLAY_NAME} 실행 중`,
  text: "작업 표시줄 오른쪽 알림 영역(안 보이면 ^ 안)에 상태 아이콘이 있습니다. 초록 정상, 주황 확인 필요, 빨강 오류. 클릭하면 관리 화면이 열립니다.",
};
export const WINDOW_CLOSED_HINT = {
  title: "관리 화면을 닫았습니다",
  text: `${DISPLAY_NAME}은(는) 트레이(macOS: 메뉴 막대)에서 계속 실행됩니다. 아이콘을 클릭하면 관리 화면이 다시 열립니다.`,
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
