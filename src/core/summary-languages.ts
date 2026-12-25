// Everything a language adds besides its locale files: summary-prompts.json, one row per language.
// The capture hook gets the words and notice texts of all languages (a conversation is not always in the UI language).

import prompts from "../summary-prompts.json";

export const SUMMARY_LANGUAGES = prompts;

/** SETTINGS.languages of the capture hook template. */
export const captureLanguageSettings = () => ({
  summaryPromptOpeners: Object.values(prompts).map((row) => row.OPENER),
  earlierWork: Object.values(prompts).map((row) => row.EARLIER_WORK).join("|"),
  hookText: Object.fromEntries(Object.entries(prompts).map(([language, row]) => [language, row.HOOK_TEXT])),
});
