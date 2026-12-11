// Format checks shared by the stages: required headings per prompt, Chinese mixing, section helpers.

import { chineseMixRatio } from "../../../src/maintenance/summarizer.ts";
import { hanCount } from "./gateway.ts";

export { chineseMixRatio };

export function missingHeadings(text: string, headings: string[]): string[] {
  return headings.filter((h) => !text.includes(h));
}

/** Same rule as the production check: more than 3% Han among Han and Hangul letters, at least 6 Han letters. */
export function isChineseMixed(text: string): boolean {
  return hanCount(text) >= 6 && chineseMixRatio(text) > 0.03;
}

/** Problems of one answer: missing headings, plus one for Chinese mixing (production "defects"). */
export function defectsOf(text: string, headings: string[]): number {
  return missingHeadings(text, headings).length + (isChineseMixed(text) ? 1 : 0);
}

/** Text of one "## heading" section, without the heading line. */
export function section(text: string, heading: string): string {
  const i = text.indexOf(heading);
  if (i < 0) return "";
  const rest = text.slice(i + heading.length);
  const j = rest.search(/\n## /);
  return (j < 0 ? rest : rest.slice(0, j)).trim();
}

/** Concrete names in a text: `code`, #issue numbers, URLs, paths. */
export function entities(text: string): Set<string> {
  const found = [
    ...(text.match(/`[^`]{2,}`/g) ?? []).map((x) => x.slice(1, -1)),
    ...(text.match(/#\d{4,}/g) ?? []),
    ...(text.match(/https?:\/\/\S+/g) ?? []),
    ...(text.match(/[A-Za-z]:\\[^\s,;)`]+|\/[\w.-]+(?:\/[\w.-]+)+/g) ?? []),
  ];
  return new Set(found);
}
