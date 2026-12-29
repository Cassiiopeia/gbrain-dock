// Why a gbrain or model call failed, in words for the screen. One registry maps the raw error text to a stable code,
// a short line and a hint (both from the locale files); the raw text stays available as the detail. A new known error is one entry in RULES.
import { m } from "./i18n.ts";

/** What a failure says about the retry policy of the summaries (see maintenance/summary-failure.ts). */
export type FailureKind = "key" | "connection" | "server" | "timeout" | "empty" | "other";

export interface FailureReason {
  /** Stable id of the rule that matched; "unknown" when none did. */
  code: string;
  /** One short line. */
  text: string;
  /** What the user can do about it. */
  hint: string;
  /** The raw error text, for the collapsed details. */
  detail: string;
}

interface Rule {
  code: string;
  pattern: RegExp;
  kind: FailureKind;
}

/** The first matching rule wins, so a specific rule sits before a general one. Texts: locale keys failure.<code>.text and failure.<code>.hint. */
const RULES: Rule[] = [
  { code: "retention", pattern: /^(?:retention cleanup|original cleanup):/i, kind: "other" },
  { code: "write_pending", pattern: /write_pending/, kind: "other" },
  // Another gbrain process has the brain open: it has to be closed. The other two clear by themselves.
  { code: "brain_in_use", pattern: /\bpglite_busy\b/, kind: "other" },
  { code: "brain_busy", pattern: /\b(?:writer_busy|lock_busy)\b/, kind: "other" },
  { code: "mcp_auth", pattern: /gbrain [\w-]+ HTTP (?:401|403)\b/, kind: "other" },
  { code: "dimension", pattern: /dim(?:ension)? mismatch/i, kind: "other" },
  { code: "model_missing", pattern: /model ['"]?[\w./:-]+['"]? not found/i, kind: "other" },
  { code: "key", pattern: /API key|HTTP (?:401|403)\b/i, kind: "key" },
  { code: "timeout", pattern: /timed? ?out|did not answer within|abort/i, kind: "timeout" },
  { code: "empty", pattern: /empty (?:summary|answer)|no content/i, kind: "empty" },
  { code: "too_large", pattern: /HTTP 413|(?:payload|content|request|body) too large|too large|exceeds? (?:the )?(?:size|limit)/i, kind: "other" },
  { code: "server", pattern: /HTTP (?:5\d\d|429)\b|Internal Server Error|Bad Gateway|Service Unavailable|Too Many Requests/i, kind: "server" },
  { code: "connection", pattern: /fetch failed|ECONN|ConnectionRefused|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket|network|certificate|CERT_|unable to (?:connect|verify)/i, kind: "connection" },
  { code: "slug_taken", pattern: /another session already uses (?:the )?(?:page )?name|same name \(/i, kind: "other" },
  // File work outside summaries (backup, restore) is explained here too: access and space are not "could not read".
  { code: "permission", pattern: /EACCES|EPERM|permission denied|operation not permitted/i, kind: "other" },
  { code: "disk_full", pattern: /ENOSPC|EDQUOT|no space left/i, kind: "other" },
  { code: "unreadable", pattern: /ENOENT|EBUSY|EISDIR|no such file|JSON Parse|Unexpected (?:token|end|EOF)|SyntaxError/i, kind: "other" },
  // The model server answered an embedding request with something no rule above names
  { code: "embed_refused", pattern: /\[embed\([^\]]*\)\]/, kind: "other" },
];

const UNKNOWN_CODE = "unknown";

function reasonTexts(code: string): { text: string; hint: string } {
  return { text: m(`failure.${code}.text`), hint: m(`failure.${code}.hint`) };
}

export function explainFailure(raw: string): FailureReason {
  const rule = RULES.find((candidate) => candidate.pattern.test(raw));
  const code = rule?.code ?? UNKNOWN_CODE;
  return { code, ...reasonTexts(code), detail: raw };
}

export function classifyFailure(raw: string): FailureKind {
  return RULES.find((candidate) => candidate.pattern.test(raw))?.kind ?? "other";
}

/** The hint of the rule that stands for this kind (the rule's code is the kind's name); the unknown hint for "other". */
export function actionFor(kind: FailureKind): string {
  const rule = RULES.find((candidate) => candidate.code === kind);
  return reasonTexts(rule?.code ?? UNKNOWN_CODE).hint;
}

/** A run that could not have the brain: gbrain's own code for it, or the sentence made from it that a run kept. */
export function takenReason(raw: string): { code: string; sentence: string } | null {
  const found = explainFailure(raw).code;
  for (const code of ["brain_in_use", "brain_busy"]) {
    const sentence = `${m(`failure.${code}.text`)}. ${m(`failure.${code}.hint`)}`;
    if (found === code || raw.includes(sentence)) return { code, sentence };
  }
  return null;
}
