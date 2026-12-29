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

// gbrain refusing a call: only the shape of an error, since its notices and file names hold the same words.
// Another gbrain process has the brain open and has to be closed; the other two clear by themselves.
const BRAIN_IN_USE = /(?:Error \[|"code":\s*")pglite_busy\b/;
const BRAIN_BUSY = /(?:Error \[|"code":\s*")(?:writer_busy|lock_busy)\b/;

/** The first matching rule wins, so a specific rule sits before a general one. Texts: locale keys failure.<code>.text and failure.<code>.hint. */
const RULES: Rule[] = [
  { code: "retention", pattern: /^(?:retention cleanup|original cleanup):/i, kind: "other" },
  { code: "write_pending", pattern: /write_pending/, kind: "other" },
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
  // Last, so that another reason in the same output is the one that is said
  { code: "brain_in_use", pattern: BRAIN_IN_USE, kind: "other" },
  { code: "brain_busy", pattern: BRAIN_BUSY, kind: "other" },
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

function taken(code: "brain_in_use" | "brain_busy"): { code: string; sentence: string } {
  return { code, sentence: `${m(`failure.${code}.text`)}. ${m(`failure.${code}.hint`)}` };
}

/** gbrain's answer when a run could not have the brain, whatever else the output holds. */
export function takenReason(output: string): { code: string; sentence: string } | null {
  return BRAIN_IN_USE.test(output) ? taken("brain_in_use") : BRAIN_BUSY.test(output) ? taken("brain_busy") : null;
}

/** The sentence a run kept for it. Raw output kept as the reason (some files failed) is not read as this. */
export function keptTakenReason(text: string): { code: string; sentence: string } | null {
  return [taken("brain_in_use"), taken("brain_busy")].find(({ sentence }) => text.includes(sentence)) ?? null;
}
