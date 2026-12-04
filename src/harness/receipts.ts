// What gbrain-dock wrote into one harness target, so updates and removal touch only what still matches.
// <stateDir>/receipts/<harness>/<sha1 of lower-cased target root>.json

import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readJsonObject, writeJsonAtomic } from "../core/fsutil.ts";
import type { CommentStyle } from "../core/blocks.ts";

export const RECEIPT_SCHEMA = 1;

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
      /** The exact value gbrain-dock wrote (may contain a bearer token: receipts are private files). */
      value: unknown;
      /** Legacy, written by gbrain-dock <= 0.2.2: the entry it replaced; remove restores it. */
      previous?: unknown;
      /** True when gbrain-dock created the file. */
      createdFile?: boolean;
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
  writeJsonAtomic(path, receipt, { private: true });
  return path;
}

export function deleteReceipt(stateDir: string, harness: string, root: string): void {
  rmSync(receiptPath(stateDir, harness, root), { force: true });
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
