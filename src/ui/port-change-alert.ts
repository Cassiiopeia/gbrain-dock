// Korean texts for an automatic port move: the dashboard alert and the tray tooltip.

import type { PortChange, PortChangeNotice } from "../serve/port-assign.ts";
import type { StatusAlert } from "./types.ts";
import { labels, m } from "../core/i18n.ts";

const PORT_NAME: Record<PortChange["name"], string> = labels({ port: "gbrain", uiPort: "port-change-alert.01" });

function moves(notice: PortChangeNotice): string {
  return notice.changes.map((change) => `${PORT_NAME[change.name]} ${change.from} -> ${change.to}`).join(", ");
}

/** Dashboard alert while a port-change notice is pending (it is dropped at the next start of gbrain-dock). */
export function portChangeAlert(notice: PortChangeNotice | null | undefined): StatusAlert | null {
  if (!notice?.changes.length) return null;
  const rewired = notice.rewired.length ? ` ${m("port-change-alert.02", { length: notice.rewired.length })}` : "";
  const failed = notice.failed.length ? ` ${m("port-change-alert.03", { join: notice.failed.join(", ") })}` : "";
  return {
    title: `${m("port-change-alert.04", { notice: moves(notice) })}`,
    detail: `${m("port-change-alert.05", { rewired, failed })}`,
    command: notice.failed.length ? "gbrain-dock harness install --apply" : undefined,
  };
}

/** Tray tooltip suffix (Windows keeps at most 63 characters of a tooltip). */
export function portChangeTooltip(base: string, notice: PortChangeNotice | null | undefined): string {
  if (!notice?.changes.length) return base;
  const text = `${base} ${m("port-change-alert.06")} ${notice.changes.map((change) => `${PORT_NAME[change.name]} ${change.to}`).join(", ")})`;
  return text.length <= 63 ? text : text.slice(0, 63);
}
