import DefaultTheme from "vitepress/theme";
import type { Theme } from "vitepress";
import "./custom.css";

// The front pages (/, /ko/, /zh/) are the landing pages from site/landing/, not VitePress pages.
// A move to one of them (logo link, language menu) opens the page anew instead of a client-side route change.
const LANDING = ["/gbrain-dock/", "/gbrain-dock/ko/", "/gbrain-dock/zh/"].flatMap((path) => [path, `${path}index`, `${path}index.html`]);

export default {
  extends: DefaultTheme,
  enhanceApp({ router }) {
    if (typeof window === "undefined") return;
    const before = router.onBeforeRouteChange;
    router.onBeforeRouteChange = (to) => {
      if (LANDING.includes(new URL(to, window.location.href).pathname)) {
        window.location.assign(to);
        return false;
      }
      return before?.(to);
    };
  },
} satisfies Theme;
