// Reads the model's answer: a tolerant JSON extractor (code fences, text around the JSON, trailing commas, a cut-off
// end) and a validator that keeps only well-formed decisions for folders it knows. Never throws.

import type { DiscoverCategory } from "../core/contract-discover.ts";

export interface AiDecision {
  recommend: boolean;
  category: DiscoverCategory;
  reason: string;
  sourceName: string | null;
  confidence: "high" | "medium" | "low" | null;
}

export interface ParsedAnswer {
  decisions: Map<string, AiDecision>;
  /** Entries dropped: unknown id, wrong types or an unknown category. */
  rejected: number;
}

const CATEGORIES: DiscoverCategory[] = ["work_docs", "code_docs", "notes", "noise"];
const MAX_REASON = 100;

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Not valid as is; the caller tries the repaired variants.
    return undefined;
  }
}

function dropTrailingCommas(text: string): string {
  let out = "";
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      out += char;
      if (char === "\\") out += text[++index] ?? "";
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    if (char === ",") {
      const next = text.slice(index + 1).match(/^\s*([}\]])/);
      if (next) continue;
    }
    out += char;
  }
  return out;
}

/** Cuts a cut-off answer back to its last finished element and closes what is still open, so the part that arrived can be read. */
function closeOpen(text: string): string {
  const scan = (limit: number) => {
    const stack: string[] = [];
    let inString = false;
    let cut = -1;
    for (let index = 0; index < limit; index++) {
      const char = text[index];
      if (inString) {
        if (char === "\\") index++;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "{") stack.push("}");
      else if (char === "[") stack.push("]");
      else if (char === "}" || char === "]") {
        stack.pop();
        if (stack.length > 0) cut = index + 1;
      }
    }
    return { stack, cut };
  };
  const { cut } = scan(text.length);
  if (cut < 0) return text;
  return text.slice(0, cut) + scan(cut).stack.reverse().join("");
}

/** First balanced {...} or [...] in the text (string aware), or the rest of the text when it never closes. */
function firstJsonSpan(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index++;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") stack.push("}");
    else if (char === "[") stack.push("]");
    else if (char === "}" || char === "]") {
      stack.pop();
      if (!stack.length) return text.slice(start, index + 1);
    }
  }
  return text.slice(start);
}

/** The JSON value in a model answer, or undefined when there is none. */
export function extractJson(raw: string): unknown {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) return undefined;
  const direct = tryParse(text);
  if (direct !== undefined) return direct;
  const fenced = text.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  for (const source of [fenced?.[1], text]) {
    if (!source) continue;
    const span = firstJsonSpan(source);
    if (!span) continue;
    for (const variant of [span, dropTrailingCommas(span), dropTrailingCommas(closeOpen(span))]) {
      const parsed = tryParse(variant);
      if (parsed !== undefined) return parsed;
    }
  }
  return undefined;
}

function asBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["true", "yes", "y", "\uc608", "\ucd94\ucc9c"].includes(text)) return true;
    if (["false", "no", "n", "\uc544\ub2c8\uc624", "\uc81c\uc678"].includes(text)) return false;
  }
  return null;
}

export function cleanReason(value: unknown): string {
  if (typeof value !== "string") return "";
  // The text is shown in the UI and written to nothing else: one line, no control characters, bounded length.
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 1)}…` : text;
}

function cleanSource(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).toLowerCase();
  return slug || null;
}

function asConfidence(value: unknown): AiDecision["confidence"] {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return text === "high" || text === "medium" || text === "low" ? text : null;
}

function itemsOf(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const items = (value as Record<string, unknown>).items ?? (value as Record<string, unknown>).results ?? (value as Record<string, unknown>).folders;
    if (Array.isArray(items)) return items;
  }
  return null;
}

/** Decisions of a model answer for the folders in knownIds; the first entry for an id wins (a repeated id is a duplicate). */
export function parseAnswer(raw: string, knownIds: ReadonlySet<string>): ParsedAnswer | null {
  const items = itemsOf(extractJson(raw));
  if (!items) return null;
  const decisions = new Map<string, AiDecision>();
  let rejected = 0;
  for (const item of items) {
    const record = item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : null;
    const id = typeof record?.id === "string" ? record.id.trim() : "";
    const recommend = asBoolean(record?.rec ?? record?.recommend);
    const category = String(record?.cat ?? record?.category ?? "").trim().toLowerCase() as DiscoverCategory;
    if (!record || !knownIds.has(id) || decisions.has(id) || recommend === null || !CATEGORIES.includes(category)) {
      rejected++;
      continue;
    }
    decisions.set(id, {
      recommend: category === "noise" ? false : recommend,
      category,
      reason: cleanReason(record.why ?? record.reason),
      sourceName: cleanSource(record.src ?? record.sourceName),
      confidence: asConfidence(record.conf ?? record.confidence),
    });
  }
  return { decisions, rejected };
}
