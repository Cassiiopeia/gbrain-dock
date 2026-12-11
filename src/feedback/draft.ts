// The text of a feedback report and the GitHub "new issue" address that carries it. Everything is masked here, once, so
// what the preview shows and what the address holds are the same words.

import { senderText, type FeedbackInput } from "../core/contract-feedback.ts";
import { DISPLAY_NAME } from "../core/product.ts";
import { m } from "../core/i18n.ts";
import type { Masker } from "../logs/mask.ts";
import { KIND_LABEL, KIND_TEXT_KEY, MAX_URL_LENGTH, NEW_ISSUE_URL } from "./constants.ts";
import type { SystemInfo } from "./system-info.ts";

export interface DraftParts {
  input: FeedbackInput;
  /** null when the user left the system information out. */
  system: SystemInfo | null;
  /** Lines under the attachment heading: the log zip note and one line per saved screenshot. */
  attachments: string[];
}

export interface Draft {
  title: string;
  description: string;
  labels: string[];
}

function compose(parts: DraftParts, body: string, cut = false): string {
  const { input, system, attachments } = parts;
  const text = cut ? `${body.trimEnd()}\n\n${m("feedback-draft.cut")}` : body.trim();
  const sections = [
    `**${m("feedback-draft.kind")}:** ${m(KIND_TEXT_KEY[input.kind])}\n**${m("feedback-draft.sender")}:** ${senderText(input)}`,
    `### ${m("feedback-draft.content")}\n\n${text || m("feedback-draft.no-content")}`,
  ];
  if (system) {
    sections.push(`### ${m("feedback-draft.system")}\n\n${system.lines.map((line) => `- ${line}`).join("\n")}`);
    if (system.errors.length) sections.push(`### ${m("feedback-draft.errors")}\n\n${system.errors.map((line) => `- ${line}`).join("\n")}`);
  }
  if (attachments.length) sections.push(`### ${m("feedback-draft.attachments")}\n\n${attachments.map((line) => `- ${line}`).join("\n")}`);
  sections.push(`_${m("feedback-draft.footer", { product: DISPLAY_NAME })}_`);
  return sections.join("\n\n");
}

function build(parts: DraftParts, body: string, mask: Masker, cut = false): Draft {
  return { title: mask(parts.input.title.trim()), description: mask(compose(parts, body, cut)), labels: [KIND_LABEL[parts.input.kind]] };
}

export function buildDraft(parts: DraftParts, mask: Masker): Draft {
  return build(parts, parts.input.body, mask);
}

const enc = encodeURIComponent;

export function newIssueUrl(draft: Draft): string {
  return `${NEW_ISSUE_URL}?title=${enc(draft.title)}&body=${enc(draft.description)}&labels=${enc(draft.labels.join(","))}`;
}

/**
 * A draft whose address stays under MAX_URL_LENGTH: the recent errors go first, then the system lines, then the end
 * of the user's own text. `isShortened` tells the user something was left out.
 */
export function fitForUrl(parts: DraftParts, mask: Masker): { draft: Draft; url: string; isShortened: boolean } {
  const fits = (draft: Draft) => newIssueUrl(draft).length <= MAX_URL_LENGTH;
  let work: DraftParts = { ...parts, system: parts.system && { lines: [...parts.system.lines], errors: [...parts.system.errors] } };
  let draft = buildDraft(work, mask);
  let isShortened = false;
  while (!fits(draft) && work.system && (work.system.errors.length || work.system.lines.length > 3)) {
    isShortened = true;
    if (work.system.errors.length) work.system.errors.pop();
    else work.system.lines.pop();
    draft = buildDraft(work, mask);
  }
  if (!fits(draft) && work.system) {
    isShortened = true;
    work = { ...work, system: null };
    draft = buildDraft(work, mask);
  }
  if (!fits(draft)) {
    isShortened = true;
    const body = parts.input.body;
    // The longest beginning of the text that still fits (the encoded size grows with the text, so a search finds it).
    let low = 0;
    let high = body.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits(build(work, body.slice(0, middle), mask, true))) low = middle;
      else high = middle - 1;
    }
    draft = build(work, body.slice(0, low), mask, true);
  }
  return { draft, url: newIssueUrl(draft), isShortened };
}
