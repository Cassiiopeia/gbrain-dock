// Texts of the dashboard notice shown while the UI is not in the WebView2 app window.

import { m } from "../core/i18n.ts";
import { redactText } from "../core/redact.ts";
import type { WindowFallback } from "./window/state.ts";
import type { WindowNotice } from "./types.ts";

export function windowNotice(fallback: Pick<WindowFallback, "reason" | "runtimeMissing"> | null | undefined): WindowNotice | null {
  if (!fallback) return null;
  return {
    title: m("window-notice.01"),
    ...(fallback.runtimeMissing ? { hint: m("window-notice.02") } : {}),
    reason: redactText(fallback.reason),
  };
}
