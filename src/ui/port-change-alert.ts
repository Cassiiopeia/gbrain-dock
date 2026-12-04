// Korean texts for an automatic port move: the dashboard alert and the tray tooltip.

import type { PortChange, PortChangeNotice } from "../serve/port-assign.ts";
import type { StatusAlert } from "./types.ts";

const PORT_NAME: Record<PortChange["name"], string> = { port: "gbrain", uiPort: "웹 UI" };

function moves(notice: PortChangeNotice): string {
  return notice.changes.map((change) => `${PORT_NAME[change.name]} ${change.from} -> ${change.to}`).join(", ");
}

/** Dashboard alert while a port-change notice is pending (it is dropped at the next start of gbrain-dock). */
export function portChangeAlert(notice: PortChangeNotice | null | undefined): StatusAlert | null {
  if (!notice?.changes.length) return null;
  const rewired = notice.rewired.length ? ` 연결된 도구 ${notice.rewired.length}개를 새 포트로 다시 연결했습니다.` : "";
  const failed = notice.failed.length ? ` 다시 연결하지 못한 도구: ${notice.failed.join(", ")}. 아래 명령으로 다시 시도하세요.` : "";
  return {
    title: `포트 자동 변경: ${moves(notice)} (다른 프로그램이 사용 중)`,
    detail: `기존 포트를 다른 프로그램이 쓰고 있어 pgb가 빈 포트로 옮기고 설정에 저장했습니다. 그 프로그램은 종료하지 않습니다.${rewired}${failed} 열려 있는 AI 도구 세션은 다시 시작하세요.`,
    command: notice.failed.length ? "gbrain-dock harness install --apply" : undefined,
  };
}

/** Tray tooltip suffix (Windows keeps at most 63 characters of a tooltip). */
export function portChangeTooltip(base: string, notice: PortChangeNotice | null | undefined): string {
  if (!notice?.changes.length) return base;
  const text = `${base} (포트 변경: ${notice.changes.map((change) => `${PORT_NAME[change.name]} ${change.to}`).join(", ")})`;
  return text.length <= 63 ? text : text.slice(0, 63);
}
