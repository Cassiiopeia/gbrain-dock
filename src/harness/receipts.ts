// What gbrain-dock wrote into one harness target, so updates and removal touch only what still matches.
// <stateDir>/receipts/<harness>/<sha1 of lower-cased target root>.json

import { createHash } from "node:crypto";
import { chmodSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import type { CommentStyle } from "../core/blocks.ts";
import { ITEM_MCP } from "./shared.ts";

export type ReceiptItem =
  | {
      kind: "file";
      item: string;
      path: string;
      /** sha256 of the bytes gbrain-dock wrote. */
      sha256: string;
      /** Legacy, written by gbrain-dock <= 0.2.2: backup of the user's file it replaced; remove restores it. */
      adopted?: { backup: string; sha256: string };
    }
  | {
      kind: "json";
      item: string;
      path: string;
      pointer: string[];
      jsonc?: boolean;
      /** jsonDigest() of the value gbrain-dock wrote; the value itself may hold an access key and is not kept. */
      sha256: string;
      /** Legacy, written by gbrain-dock <= 0.7.0: the value itself. Replaced by sha256 on the next write. */
      value?: unknown;
      /** Legacy, written by gbrain-dock <= 0.2.2: the entry it replaced; remove restores it. */
      previous?: unknown;
      /** True when gbrain-dock created the file. */
      createdFile?: boolean;
      /** Set when gbrain-dock replaced the user's own entry on request: the backup copy of the whole file that still holds it; remove puts the entry back. */
      replaced?: { backup: string };
    }
  | {
      kind: "block";
      item: string;
      path: string;
      id: string;
      style: CommentStyle;
      /** sha256 of normalizeBody(body). */
      sha256: string;
      createdFile?: boolean;
      /** Legacy, written by gbrain-dock <= 0.2.2: the section it replaced; remove restores it. */
      adopted?: { backup: string; original: string };
    }
  | { kind: "official"; item: string; argv: string[]; undoArgv?: string[]; env?: Record<string, string> };

export interface Receipt {
  schema: number;
  harness: string;
  target: string;
  root: string;
  dockVersion: string;
  writtenAt: string;
  backupDir: string | null;
  items: ReceiptItem[];
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, one]) => [key, sortKeys(one)]));
}

/** Same digest whatever the key order. */
export function jsonDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(sortKeys(value)) ?? "").digest("hex");
}

/** True when `current` is still what the receipt says gbrain-dock wrote. */
export function isRecordedValue(record: Extract<ReceiptItem, { kind: "json" }>, current: unknown): boolean {
  return jsonDigest(current) === (record.sha256 ?? jsonDigest(record.value));
}

function withoutStoredValue(item: ReceiptItem): ReceiptItem {
  if (item.kind !== "json" || item.value === undefined) return item;
  const { value, ...rest } = item;
  return { ...rest, sha256: jsonDigest(value) };
}

export function receiptKey(root: string): string {
  return createHash("sha1").update(root.replace(/[\\/]+$/, "").toLowerCase()).digest("hex");
}

export function receiptPath(stateDir: string, harness: string, root: string): string {
  return join(stateDir, "receipts", harness, `${receiptKey(root)}.json`);
}

export function readReceipt(stateDir: string, harness: string, root: string): Receipt | null {
  const read = readJsonObject(receiptPath(stateDir, harness, root));
  return read.state === "ok" ? (read.value as unknown as Receipt) : null;
}

export function writeReceipt(stateDir: string, receipt: Receipt): string {
  const path = receiptPath(stateDir, receipt.harness, receipt.root);
  writeJsonAtomic(path, { ...receipt, items: receipt.items.map(withoutStoredValue) }, { private: true });
  return path;
}

export function deleteReceipt(stateDir: string, harness: string, root: string): void {
  rmSync(receiptPath(stateDir, harness, root), { force: true });
}

/** Rewrites receipts an older version left with access keys in them. */
export function scrubReceipts(stateDir: string): void {
  for (const receipt of listReceipts(stateDir)) {
    if (receipt.items.some((item) => item.kind === "json" && item.value !== undefined)) writeReceipt(stateDir, receipt);
  }
}

/** True when gbrain-dock wrote an MCP entry into some AI tool: that tool talks to gbrain-dock's server. */
export function hasMcpEntryReceipt(stateDir: string): boolean {
  return listReceipts(stateDir).some((receipt) => receipt.items.some((item) => item.kind === "json" && item.item === ITEM_MCP));
}

export function listReceipts(stateDir: string): Receipt[] {
  const base = join(stateDir, "receipts");
  if (!existsSync(base)) return [];
  const out: Receipt[] = [];
  for (const harness of readdirSync(base)) {
    for (const file of readdirSync(join(base, harness))) {
      const read = readJsonObject(join(base, harness, file));
      if (read.state === "ok") out.push(read.value as unknown as Receipt);
    }
  }
  return out;
}

/** Files that hold the MCP entry Dock wrote are made owner-only; other files and users' own files are not touched.
 *  Runs at every start. Returns how many files were narrowed. */
export function narrowMcpFiles(stateDir: string, platform: NodeJS.Platform = process.platform): number {
  if (platform === "win32") return 0;
  const receiptsDir = join(stateDir, "receipts");
  if (!existsSync(receiptsDir)) return 0;
  let narrowed = 0;
  for (const harness of readdirSync(receiptsDir, { withFileTypes: true })) {
    if (!harness.isDirectory()) continue;
    for (const name of readdirSync(join(receiptsDir, harness.name))) {
      const read = readJsonObject(join(receiptsDir, harness.name, name));
      if (read.state !== "ok") continue;
      for (const item of (read.value as unknown as Receipt).items ?? []) {
        if (item.kind === "official" || item.item !== ITEM_MCP) continue;
        try {
          if ((statSync(item.path).mode & 0o077) === 0) continue;
          chmodSync(item.path, 0o600);
          narrowed++;
        } catch {
          // Gone or not ours to change: leave it
        }
      }
    }
  }
  return narrowed;
}
