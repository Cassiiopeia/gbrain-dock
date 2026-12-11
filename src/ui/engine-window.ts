// The dashboard's app-window button over the engine API.

import type { EngineCalls } from "./engine-calls.ts";
import type { WindowViewMethods } from "./types-window.ts";

export function windowMethods(calls: EngineCalls): WindowViewMethods {
  return {
    openAppWindow: () => calls.call<{ opened: boolean; mode: string; reason: string | null }>("POST", "/ui/window/open", {}),
  };
}
