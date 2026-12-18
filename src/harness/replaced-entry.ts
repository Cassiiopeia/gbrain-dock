// A tool's own gbrain entry replaced by gbrain-dock's because the user pressed the button (never automatic):
// the plan step, the receipt lookup for the status screen, and reading the original back from the backup for the restore.

import { existsSync } from "node:fs";
import { getPointer, readJsonObject } from "../core/fsutil.ts";
import type { Receipt, ReceiptItem } from "./receipts.ts";
import { ITEM_MCP, MCP_POINTER } from "./shared.ts";
import type { Step } from "./types.ts";

type JsonReceiptItem = Extract<ReceiptItem, { kind: "json" }>;

/** Replace step for the MCP entry that is the user's own: one backup of the file, then gbrain-dock's entry. */
export function replaceOwnEntryStep(path: string, value: unknown, jsonc?: boolean): Step {
  return {
    op: "json_replace",
    path,
    pointer: MCP_POINTER,
    value,
    jsonc,
    item: ITEM_MCP,
    summary: "replace your own mcpServers.gbrain with gbrain-dock's (the file is backed up first; Restore puts your entry back)",
  };
}

/** What a tool's status shows after a replace: where the entry was, and the backup that holds the original. */
export interface ReplacedOriginal {
  path: string;
  backup: string;
  /** False when the backup file is gone: the entry can no longer be put back. */
  isBackupPresent: boolean;
}

export function replacedOriginalOf(receipt: Receipt | null): ReplacedOriginal | null {
  const record = receipt?.items.find((item): item is JsonReceiptItem => item.kind === "json" && item.item === ITEM_MCP && item.replaced !== undefined);
  if (!record?.replaced) return null;
  return { path: record.path, backup: record.replaced.backup, isBackupPresent: existsSync(record.replaced.backup) };
}

/** The entry to put back on remove: the user's original from the backup (or the legacy `previous`); undefined when there is none. */
export function originalEntryOf(record: JsonReceiptItem, pointer: string[], jsonc?: boolean): unknown {
  if (record.replaced) {
    const backup = readJsonObject(record.replaced.backup, { jsonc });
    return backup.state === "ok" ? getPointer(backup.value, pointer) : undefined;
  }
  return record.previous;
}
