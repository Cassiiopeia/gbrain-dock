// Detection of a gbrain section outside gbrain-dock markers in an omp or pi AGENTS.md (reported, never touched).

import { PRODUCT_NAME } from "../core/product.ts";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Text with gbrain-dock marker blocks blanked out (same length), so detection never matches inside them. */
function maskDockBlocks(text: string): string {
  return text.replace(new RegExp(`<!-- ${PRODUCT_NAME}:[\\w.-]+:begin -->[\\s\\S]*?<!-- ${PRODUCT_NAME}:[\\w.-]+:end -->`, "g"), (block) => block.replace(/[^\r\n]/g, " "));
}

export interface ForeignSection {
  /** First line of the section (heading or marker comment). */
  heading: string;
  /** Regex (flag m) matching the whole section. */
  pattern: string;
  text: string;
}

/**
 * A gbrain rules section outside gbrain-dock markers: a heading mentioning gbrain up to the next heading of the same or higher
 * level, or an HTML comment mentioning gbrain up to a closing gbrain comment or the next heading; the earliest wins.
 */
export function findForeignRulesSection(text: string): ForeignSection | null {
  const masked = maskDockBlocks(text);
  const candidates: ForeignSection[] = [];
  const heading = masked.match(/^(#{1,6})[ \t]+[^\r\n]*gbrain[^\r\n]*$/im);
  if (heading && heading.index !== undefined) {
    const level = heading[1].length;
    const line = heading[0].replace(/\s+$/, "");
    const next = `#{1,${level}}[ \\t]`;
    const pattern = `^${escapeRegExp(line)}[ \\t]*(?:\\r?\\n(?!${next}).*)*?(?=\\s*(?:\\r?\\n${next}|(?![\\s\\S])))`;
    candidates.push({ heading: line, pattern, text: "" });
  }
  const comment = masked.match(new RegExp(`^<!--(?![^\\r\\n]*${PRODUCT_NAME}:)[^\\r\\n]*gbrain[^\\r\\n]*-->[ \\t]*$`, "im"));
  if (comment && comment.index !== undefined) {
    const line = comment[0].replace(/\s+$/, "");
    const rest = masked.slice(comment.index + comment[0].length);
    const close = rest.match(/^<!--[^\r\n]*(?:end|\/)[^\r\n]*gbrain[^\r\n]*-->[ \t]*$/im);
    const pattern = close
      ? `^${escapeRegExp(line)}[\\s\\S]*?^${escapeRegExp(close[0].replace(/\s+$/, ""))}`
      : `^${escapeRegExp(line)}[ \\t]*(?:\\r?\\n(?!#{1,6}[ \\t]).*)*?(?=\\s*(?:\\r?\\n#{1,6}[ \\t]|(?![\\s\\S])))`;
    candidates.push({ heading: line, pattern, text: "" });
  }
  let best: (ForeignSection & { index: number }) | null = null;
  for (const candidate of candidates) {
    const match = masked.match(new RegExp(candidate.pattern, "m"));
    if (!match || match.index === undefined) continue;
    if (!best || match.index < best.index) best = { ...candidate, text: text.slice(match.index, match.index + match[0].length), index: match.index };
  }
  if (!best) return null;
  const { index: _index, ...section } = best;
  return section;
}
