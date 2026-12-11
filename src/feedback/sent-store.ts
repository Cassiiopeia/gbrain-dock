// The reports this PC prepared (feedback-sent.json in the state folder): what the sent list shows.

import { join } from "node:path";
import type { SentFeedback } from "../core/contract-feedback.ts";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";

const FILE = "feedback-sent.json";
/** The newest entries kept. */
const KEEP = 50;

export function readSent(stateDir: string): SentFeedback[] {
  const read = readJsonObject(join(stateDir, FILE));
  if (read.state !== "ok" || !Array.isArray(read.value.items)) return [];
  return read.value.items as SentFeedback[];
}

function write(stateDir: string, items: SentFeedback[]): void {
  writeJsonAtomic(join(stateDir, FILE), { items: items.slice(0, KEEP) });
}

export function addSent(stateDir: string, item: SentFeedback): void {
  write(stateDir, [item, ...readSent(stateDir).filter((other) => other.id !== item.id)]);
}

/** Drops one entry; returns the removed entry (null when the id is unknown). */
export function removeSent(stateDir: string, id: string): SentFeedback | null {
  const items = readSent(stateDir);
  const found = items.find((item) => item.id === id) ?? null;
  if (found) write(stateDir, items.filter((item) => item.id !== id));
  return found;
}
