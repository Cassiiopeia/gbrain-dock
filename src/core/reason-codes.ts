// The reason codes the server can send beside an English sentence. The screen says a code in its own language
// (assets/ui/locales "reason.<code>"); `bun run typecheck` fails when a code has no text in one of them.

export const REASON_CODES = [
  "userInstall",
  "sharedDatabase",
  "restoreBroken",
  "choiceNeeded",
  "rolledBackByHand",
  "updateFailed",
  "selfDidNotComplete",
  "selfRolledBack",
  "selfFailed",
  "helperWrongVersion",
  "helperServerFailed",
  "helperExited",
  "helperNoEngine",
] as const;

export interface Why {
  code: (typeof REASON_CODES)[number];
  values?: Record<string, string | number>;
  /** What led to it, when that has a code of its own. */
  cause?: Why;
}
