// "Open this screen" asked from outside the page (the tray menu's feedback entry). A window that is already open cannot
// be pointed at another address, so the page asks for the pending request every few seconds and navigates itself.

const KEEP_MS = 30_000;

let pending: { view: string; at: number } | null = null;

export function requestUiView(view: string, now = Date.now()): void {
  pending = { view, at: now };
}

/** The pending request, once: null when nothing waits or the request is older than half a minute. */
export function takeRequestedView(now = Date.now()): string | null {
  const request = pending;
  pending = null;
  return request && now - request.at <= KEEP_MS ? request.view : null;
}
