// Reads the model's answer to the pattern proposal: which folders to unite, which to leave out and in which order to
// show the recommended ones. Only well-formed entries for ids the model was given are kept. Never throws.

import { cleanReason, extractJson } from "./doc-discover-json.ts";

export interface MergeGroup {
  /** Folders to unite (at least two). */
  ids: string[];
  /** The model's verdict on the united folder; null when it gave none. */
  recommend: boolean | null;
  reason: string;
}

export interface MergeAnswer {
  groups: MergeGroup[];
  /** Folders the model would leave out of the list. */
  drop: string[];
  /** Recommended folders, most valuable first. */
  order: string[];
}

function idList(value: unknown, known: ReadonlySet<string>): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const id = typeof item === "string" ? item.trim() : "";
    if (known.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The answer, or null when the text holds no JSON object with a merges, drop or order list. */
export function parseMergeAnswer(raw: string, knownIds: ReadonlySet<string>): MergeAnswer | null {
  const value = extractJson(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!("merges" in record) && !("drop" in record) && !("order" in record)) return null;
  const groups: MergeGroup[] = [];
  for (const item of Array.isArray(record.merges) ? record.merges : []) {
    const entry = item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : null;
    const ids = idList(entry?.ids, knownIds);
    if (!entry || ids.length < 2) continue;
    groups.push({ ids, recommend: typeof entry.rec === "boolean" ? entry.rec : null, reason: cleanReason(entry.why) });
  }
  return { groups, drop: idList(record.drop, knownIds), order: idList(record.order, knownIds) };
}
