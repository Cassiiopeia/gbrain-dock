// Looks up receipt items and compares them with what is on disk now.

import { findBlock, normalizeBody } from "../core/blocks.ts";
import { fileSha256OrNull, getPointer, jsonEqual, readJsonObject, readText, sha256 } from "../core/fsutil.ts";
import type { Receipt, ReceiptItem } from "./receipts.ts";
import { isRecordedValue } from "./receipts.ts";
import type { ItemState } from "./types.ts";

export function isSameItem(a: ReceiptItem, b: ReceiptItem): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "official" && b.kind === "official") return a.item === b.item;
  if ("path" in a && "path" in b && a.path.toLowerCase() !== b.path.toLowerCase()) return false;
  if (a.kind === "json" && b.kind === "json") return jsonEqual(a.pointer, b.pointer);
  if (a.kind === "block" && b.kind === "block") return a.id === b.id;
  return true;
}

export function findFileItem(receipt: Receipt | null, path: string) {
  return receipt?.items.find((i): i is Extract<ReceiptItem, { kind: "file" }> => i.kind === "file" && i.path.toLowerCase() === path.toLowerCase());
}
export function findJsonItem(receipt: Receipt | null, path: string, pointer: string[]) {
  return receipt?.items.find(
    (i): i is Extract<ReceiptItem, { kind: "json" }> => i.kind === "json" && i.path.toLowerCase() === path.toLowerCase() && jsonEqual(i.pointer, pointer),
  );
}
export function findBlockItem(receipt: Receipt | null, path: string, id: string) {
  return receipt?.items.find((i): i is Extract<ReceiptItem, { kind: "block" }> => i.kind === "block" && i.path.toLowerCase() === path.toLowerCase() && i.id === id);
}

/** managed / modified / absent for an item gbrain-dock wrote; null when the receipt has no such item. */
export function fileState(receipt: Receipt | null, path: string): ItemState | null {
  const record = findFileItem(receipt, path);
  if (!record) return null;
  const current = fileSha256OrNull(path);
  return current === null ? "absent" : current === record.sha256 ? "managed" : "modified";
}

export function jsonState(receipt: Receipt | null, path: string, pointer: string[], jsonc = false): ItemState | null {
  const record = findJsonItem(receipt, path, pointer);
  if (!record) return null;
  const read = readJsonObject(path, { jsonc });
  if (read.state !== "ok") return read.state === "missing" ? "absent" : "modified";
  const current = getPointer(read.value, pointer);
  return current === undefined ? "absent" : isRecordedValue(record, current) ? "managed" : "modified";
}

export function blockState(receipt: Receipt | null, path: string, id: string): ItemState | null {
  const record = findBlockItem(receipt, path, id);
  if (!record) return null;
  const text = readText(path);
  const found = text === null ? null : findBlock(text, id, record.style);
  if (!found) return "absent";
  return sha256(normalizeBody(found.body)) === record.sha256 ? "managed" : "modified";
}
