// Marker-delimited blocks inside files the user also edits (AGENTS.md, CLAUDE.md, config.toml).
// Text outside the markers is never changed.

import { PRODUCT_NAME } from "./product.ts";

export type CommentStyle = "html" | "hash";

export function markers(id: string, style: CommentStyle): { begin: string; end: string } {
  if (style === "html") return { begin: `<!-- ${PRODUCT_NAME}:${id}:begin -->`, end: `<!-- ${PRODUCT_NAME}:${id}:end -->` };
  return { begin: `# >>> ${PRODUCT_NAME}:${id} >>>`, end: `# <<< ${PRODUCT_NAME}:${id} <<<` };
}

export interface BlockLocation {
  start: number;
  end: number;
  /** Text between the marker lines, without the surrounding newlines. */
  body: string;
}

export function findBlock(text: string, id: string, style: CommentStyle): BlockLocation | null {
  const { begin, end } = markers(id, style);
  const beginIndex = text.indexOf(begin);
  if (beginIndex < 0) return null;
  const endIndex = text.indexOf(end, beginIndex + begin.length);
  if (endIndex < 0) return null;
  const inner = text.slice(beginIndex + begin.length, endIndex);
  return { start: beginIndex, end: endIndex + end.length, body: inner.replace(/^\r?\n/, "").replace(/\r?\n$/, "") };
}

/** Insert or replace the block; a new block is appended after one blank line. */
export function upsertBlock(text: string, id: string, style: CommentStyle, body: string): string {
  const { begin, end } = markers(id, style);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const normalized = body.replace(/\r?\n/g, eol);
  const block = `${begin}${eol}${normalized}${eol}${end}`;
  const found = findBlock(text, id, style);
  if (found) return text.slice(0, found.start) + block + text.slice(found.end);
  if (!text) return block + eol;
  const separator = text.endsWith(eol + eol) ? "" : text.endsWith(eol) ? eol : eol + eol;
  return text + separator + block + eol;
}

/** Remove the block and the blank line gbrain-dock added before it. */
export function removeBlock(text: string, id: string, style: CommentStyle): string {
  const found = findBlock(text, id, style);
  if (!found) return text;
  let before = text.slice(0, found.start);
  let after = text.slice(found.end);
  after = after.replace(/^\r?\n/, "");
  before = before.replace(/(\r?\n)\r?\n$/, "$1");
  return before + after;
}

/** Normalize a block body for hashing: line endings and trailing spaces do not count as edits. */
export function normalizeBody(body: string): string {
  return body.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
}
