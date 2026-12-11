// The part of EngineAdapter behind the dashboard's "Open in app window" button.

export interface WindowViewMethods {
  /** Starts the WebView2 app window; it never opens another browser. opened is false with the reason when it did not appear. */
  openAppWindow(): Promise<{ opened: boolean; mode: string; reason: string | null }>;
}
