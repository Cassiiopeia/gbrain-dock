// Languages and server-side messages (tray, notifications, onboarding steps, engine answers shown in the UI).
// Strings live in src/locales/<lang>.json; the web UI has its own files in assets/ui/locales/. Missing keys fall back to
// English, then to the key itself. The language is config.language, set for the process whenever a ctx is made.
import names from "../language-names.json";
import { systemLocale } from "./system-locale.ts";
import { dictionaries } from "./locale-macro.ts" with { type: "macro" };

export type Language = string;
export const LANGUAGES = Object.entries(names).map(([id, name]) => ({id, name}));
export const MESSAGES = dictionaries("src");

let current: Language = "en";

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && LANGUAGES.some((entry) => entry.id === value);
}

/** A config value or an OS locale ("ko-KR", "zh_CN.UTF-8") to a supported language; anything else is English. */
export function toLanguage(value: unknown): Language {
  if (isLanguage(value)) return value;
  const requested = value === "system" ? systemLocale() : value;
  const tag = String(requested ?? "").replace("_", "-").split(".")[0].toLowerCase();
  const match = LANGUAGES.find(l => l.id.toLowerCase() === tag) ?? LANGUAGES.find(l => l.id.toLowerCase().split("-")[0] === tag.split("-")[0]);
  if (match) return match.id;
  if (tag.startsWith("ko")) return "ko";
  if (tag.startsWith("zh")) return "zh-CN";
  return "en";
}

export function setLanguage(language: unknown): void {
  current = toLanguage(language);
}

export function language(): Language {
  return current;
}

/** Fill {name} placeholders; unknown names stay as they are. */
export function interpolate(text: string, vars?: Record<string, unknown>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(vars, name) ? String(vars[name] ?? "") : whole));
}

/** The message for key in the current language (or `lang`). */
export function m(key: string, vars?: Record<string, unknown>, lang: Language = current): string {
  return interpolate(MESSAGES[toLanguage(lang)][key] ?? MESSAGES.en[key] ?? key, vars);
}

/**
 * A record of message keys read as messages: each property is looked up in the current language when it is read, so
 * module-level label tables follow a language change. Values that are not keys come back as they are.
 */
export function labels<T extends Record<string, string>>(keys: T): T {
  return new Proxy(keys, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "string" ? m(value) : value;
    },
  });
}
