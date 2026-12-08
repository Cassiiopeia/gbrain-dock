// Static files of the web UI. Imported as text so bun build --compile embeds every one of them in gbrain-dock.exe;
// a new file under assets/ui must be added here (test/ui-assets.test.ts checks that nothing is missing).

import appJs from "../../assets/ui/app.js" with { type: "text" };
import coreJs from "../../assets/ui/core.js" with { type: "text" };
import i18nJs from "../../assets/ui/i18n.js" with { type: "text" };
import indexHtml from "../../assets/ui/index.html" with { type: "text" };
import localeEn from "../../assets/ui/locales/en.json";
import localeKo from "../../assets/ui/locales/ko.json";
import localeZhCn from "../../assets/ui/locales/zh-CN.json";
import type { Language } from "../core/i18n.ts";
import stylesCss from "../../assets/ui/styles.css" with { type: "text" };
import captureJs from "../../assets/ui/views/capture.js" with { type: "text" };
import dashboardJs from "../../assets/ui/views/dashboard.js" with { type: "text" };
import flowJs from "../../assets/ui/views/flow.js" with { type: "text" };
import foldersJs from "../../assets/ui/views/folders.js" with { type: "text" };
import harnessJs from "../../assets/ui/views/harness.js" with { type: "text" };
import healthJs from "../../assets/ui/views/health.js" with { type: "text" };
import llmJs from "../../assets/ui/views/llm.js" with { type: "text" };
import onboardingJs from "../../assets/ui/views/onboarding.js" with { type: "text" };
import settingsJs from "../../assets/ui/views/settings.js" with { type: "text" };
import languageJs from "../../assets/ui/views/language.js" with { type: "text" };
import updateJs from "../../assets/ui/views/update.js" with { type: "text" };

export interface UiAsset {
  body: string;
  contentType: string;
}

const JS = "application/javascript; charset=utf-8";
const text = (value: unknown) => value as string;

/** Web UI strings per language (assets/ui/locales/<lang>.json), put into index.html by the server. */
export const UI_LOCALES: Record<Language, Record<string, string>> = { en: localeEn, ko: localeKo, "zh-CN": localeZhCn };

/** index.html, kept apart because the server fills in the session token. */
export const INDEX_HTML = text(indexHtml);

/** Served path -> file, every path relative to assets/ui. */
export const UI_ASSETS: Record<string, UiAsset> = {
  "/styles.css": { body: text(stylesCss), contentType: "text/css; charset=utf-8" },
  "/app.js": { body: text(appJs), contentType: JS },
  "/core.js": { body: text(coreJs), contentType: JS },
  "/i18n.js": { body: text(i18nJs), contentType: JS },
  "/views/capture.js": { body: text(captureJs), contentType: JS },
  "/views/dashboard.js": { body: text(dashboardJs), contentType: JS },
  "/views/flow.js": { body: text(flowJs), contentType: JS },
  "/views/folders.js": { body: text(foldersJs), contentType: JS },
  "/views/harness.js": { body: text(harnessJs), contentType: JS },
  "/views/health.js": { body: text(healthJs), contentType: JS },
  "/views/llm.js": { body: text(llmJs), contentType: JS },
  "/views/onboarding.js": { body: text(onboardingJs), contentType: JS },
  "/views/settings.js": { body: text(settingsJs), contentType: JS },
  "/views/language.js": { body: text(languageJs), contentType: JS },
  "/views/update.js": { body: text(updateJs), contentType: JS },
};
