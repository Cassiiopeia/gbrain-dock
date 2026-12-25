// Everything a language adds besides its locale files: summary-prompts.json, one row per language
// (summary prompt, capture-hook words, memory block of AI-tool profiles).
// The capture hook gets the words and notice texts of all languages (a conversation is not always in the UI language).

import prompts from "../summary-prompts.json";
import { toLanguage } from "./i18n.ts";

export const SUMMARY_LANGUAGES = prompts;

/** A config language to its row; a language without a row reads English. */
export function languageRow(language: unknown) {
  return prompts[toLanguage(language) as keyof typeof prompts] ?? prompts.en;
}

/** SETTINGS.languages of the capture hook template. */
export const captureLanguageSettings = () => ({
  summaryPromptOpeners: Object.values(prompts).map((row) => row.OPENER),
  earlierWork: Object.values(prompts).map((row) => row.EARLIER_WORK).join("|"),
  hookText: Object.fromEntries(Object.entries(prompts).map(([language, row]) => [language, row.HOOK_TEXT])),
});
