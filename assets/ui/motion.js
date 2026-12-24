// Screen motion: the system's "reduce motion" setting, or less motion because the person asked for it here (config motion).
const SYSTEM_QUERY = "(prefers-reduced-motion: reduce)";
let isForced = false;

export const isReducedMotion = () => isForced || window.matchMedia(SYSTEM_QUERY).matches;

/** Every stylesheet already says what stands still under the system query, so "reduce" switches those blocks on for good. */
export function applyMotion(value) {
  isForced = value === "reduce";
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSMediaRule)) continue;
      // Marked on the rule: switched to "all", its text does not name the query
      rule.isMotionRule ??= rule.media.mediaText.includes("prefers-reduced-motion: reduce");
      if (rule.isMotionRule) rule.media.mediaText = isForced ? "all" : SYSTEM_QUERY;
    }
  }
}
