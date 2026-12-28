// Web UI strings. The server puts the page's language and its strings into index.html (window.__GBRAIN_DOCK_I18N__)
// before any module runs, so t() works at import time. Missing keys fall back to English, then to the key.

const boot = globalThis.__GBRAIN_DOCK_I18N__ ?? { lang: "en", strings: {}, fallback: {}, languages: [] };

export const LANG = boot.lang;
export const LANGUAGES = boot.languages;

/** BCP 47 tag for Intl formatting. */
export const LOCALE = boot.lang === "en" ? "en-US" : boot.lang;

export function t(key, vars) {
  const text = boot.strings[key] ?? boot.fallback[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(vars, name) ? String(vars[name] ?? "") : whole));
}

// A reason the server gave as a code is said in this language. An old server, or a code this page does not know,
// keeps the server's sentence: the place is never empty.
const knownReason = (why) => (why?.code && t(`reason.${why.code}`) !== `reason.${why.code}` ? t(`reason.${why.code}`, why.values) : null);

export function saidReason(why, sentence) {
  const own = knownReason(why);
  if (own === null) return sentence ?? "";
  const cause = knownReason(why.cause);
  return cause === null ? own : `${own}: ${cause}`;
}

/** Fill every [data-i18n] element's text and [data-i18n-attr="attr:key;attr:key"] attributes (the static index.html). */
export function translateDocument(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.getAttribute("data-i18n"));
  for (const el of root.querySelectorAll("[data-i18n-attr]")) {
    for (const pair of el.getAttribute("data-i18n-attr").split(";")) {
      const [attr, key] = pair.split(":");
      if (attr && key) el.setAttribute(attr.trim(), t(key.trim()));
    }
  }
}
