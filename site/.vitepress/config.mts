import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";

const repo = "https://github.com/Cassiiopeia/gbrain-dock";

// The front pages (/, /ko/, /zh/) are not VitePress pages: `npm run build` writes the landing pages from
// site/landing/ there after the VitePress build. The old home content (screenshots, install) is at /tour.

// Landing pages that landing/place.py writes after the VitePress build, so VitePress does not list them itself
const landingPages = ["", "ko/", "zh/"];

const docsSidebar = (prefix: string, t: Record<string, string>) => [
  {
    text: t.docs,
    items: [
      { text: t.providers, link: `${prefix}/docs/providers` },
      { text: t.closed, link: `${prefix}/docs/closed-networks` },
      { text: t.customSetup, link: `${prefix}/docs/custom-setup` },
      { text: t.claude, link: `${prefix}/docs/claude-cli` },
      { text: t.arch, link: `${prefix}/docs/architecture` },
      { text: t.release, link: `${prefix}/docs/release` },
    ],
  },
];

const en = {
  docs: "Documentation",
  providers: "LLM providers",
  closed: "Closed networks",
  customSetup: "Custom setup",
  claude: "Using the claude CLI",
  arch: "Architecture",
  release: "Releases and update feed",
};

export default withMermaid(
  defineConfig({
    title: "GBrain-Dock",
    base: "/gbrain-dock/",
    cleanUrls: true,
    lastUpdated: true,
    sitemap: {
      // The trailing slash keeps the base path: relative page addresses are resolved against this URL
      hostname: "https://cassiiopeia.github.io/gbrain-dock/",
      transformItems: (items) => [...landingPages.map((url) => ({ url })), ...items],
    },
    head: [
      ["link", { rel: "icon", sizes: "16x16", href: "/gbrain-dock/favicon-16.png" }],
      ["link", { rel: "icon", sizes: "32x32", href: "/gbrain-dock/favicon-32.png" }],
      ["meta", { property: "og:image", content: "https://cassiiopeia.github.io/gbrain-dock/social-preview.png" }],
      ["link", { rel: "icon", type: "image/svg+xml", href: "/gbrain-dock/logo.svg" }],
      ["meta", { name: "theme-color", content: "#4f46e5" }],
      ["meta", { property: "og:title", content: "GBrain-Dock" }],
      ["meta", { property: "og:image", content: "https://cassiiopeia.github.io/gbrain-dock/images/dashboard.png" }],
    ],
    themeConfig: {
      logo: "/logo.svg",
      socialLinks: [{ icon: "github", link: repo }],
      search: { provider: "local" },
      editLink: { pattern: `${repo}/edit/main/site/:path` },
      footer: { message: "Released under the MIT License. gbrain is its own project by garrytan; GBrain-Dock is independent.", copyright: "GBrain-Dock contributors" },
    },
    locales: {
      root: {
        label: "English",
        lang: "en",
        themeConfig: {
          // The documents exist in English only, so the language menu goes to each language's front page
          // instead of the same path under /ko/ or /zh/ (theme/index.ts keeps the translated tour).
          i18nRouting: false,
          nav: [
            { text: "Docs", link: "/docs/providers" },
            { text: "Download", link: `${repo}/releases/latest` },
            { text: "Changelog", link: `${repo}/blob/main/CHANGELOG.md` },
          ],
          sidebar: { "/docs/": docsSidebar("", en) },
        },
      },
      ko: {
        label: "한국어",
        lang: "ko",
        link: "/ko/",
        themeConfig: {
          nav: [
            { text: "문서", link: "/docs/providers" },
            { text: "다운로드", link: `${repo}/releases/latest` },
            { text: "변경 내역", link: `${repo}/blob/main/CHANGELOG.md` },
          ],
          docFooter: { prev: "이전", next: "다음" },
          outlineTitle: "이 페이지",
        },
      },
      zh: {
        label: "简体中文",
        lang: "zh-CN",
        link: "/zh/",
        themeConfig: {
          nav: [
            { text: "文档", link: "/docs/providers" },
            { text: "下载", link: `${repo}/releases/latest` },
            { text: "更新日志", link: `${repo}/blob/main/CHANGELOG.md` },
          ],
          docFooter: { prev: "上一页", next: "下一页" },
          outlineTitle: "本页内容",
        },
      },
    },
    mermaid: {},
  }),
);
