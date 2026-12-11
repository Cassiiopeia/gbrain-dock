// What the gbrain server is used for, as the supervisor sees it: the time of the last tool call in its output, and the
// small answer on its port while maintenance holds the server stopped.

import { isToolCallLine } from "./quiet.ts";
import { startMaintenanceNotice, type MaintenanceNotice } from "./maintenance-notice.ts";

export class ServerActivity {
  private lastToolCall: number | null = null;
  private notice: MaintenanceNotice | null = null;

  /** Call with every piece of server output. */
  noteOutput(text: string, now: number): void {
    if (isToolCallLine(text)) this.lastToolCall = now;
  }

  /** Newest of the last tool call and the last start: a server that just started counts as in use. */
  lastActivityAt(startedAt: number | null): number | null {
    return Math.max(startedAt ?? 0, this.lastToolCall ?? 0) || null;
  }

  /** The notice answers on the gbrain port while the server is stopped for maintenance. */
  setNotice(on: boolean, bind: string, port: number): void {
    if (on && !this.notice) this.notice = startMaintenanceNotice(bind, port);
    else if (!on) {
      this.notice?.stop();
      this.notice = null;
    }
  }
}
