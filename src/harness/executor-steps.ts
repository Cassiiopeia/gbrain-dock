// One handler per step kind; each checks the receipt and the file before it writes anything.

import { isRecordedValue, jsonDigest } from "./receipts.ts";
import { ITEM_MCP } from "./shared.ts";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { findBlock, normalizeBody, removeBlock, upsertBlock } from "../core/blocks.ts";
import {
  deletePointer,
  detectIndent,
  fileSha256OrNull,
  getPointer,
  jsonEqual,
  readJsonObject,
  readTextToRewrite,
  setPointer,
  sha256,
  writeJsonAtomic,
  writeTextAtomic,
} from "../core/fsutil.ts";
import { findBlockItem, findFileItem, findJsonItem } from "./receipt-items.ts";
import type { Receipt, ReceiptItem } from "./receipts.ts";
import { originalEntryOf } from "./replaced-entry.ts";
import type { Plan, Step } from "./types.ts";

export type StepOutcome =
  | "written"
  | "updated"
  | "unchanged"
  | "removed"
  | "restored"
  /** The user's own entry was swapped for gbrain-dock's after a backup. */
  | "replaced"
  | "ran"
  | "skipped"
  | "skipped_modified"
  | "skipped_foreign"
  | "skipped_invalid"
  | "kept_modified"
  | "failed";

export interface StepResult {
  op: Step["op"];
  item: string;
  path?: string;
  outcome: StepOutcome;
  detail?: string;
}

/** Runs an official gbrain step (gbrain setup ...); the engine supplies it so maintenance stops can be queued. env applies to this run only. */
export type OfficialRunner = (argv: string[], maintenance: boolean, env?: Record<string, string>) => Promise<{ ok: boolean; detail: string }>;

/** What a step handler may touch while one plan is applied. */
export interface StepRun {
  plan: Plan;
  receipt: Receipt;
  runOfficial?: OfficialRunner;
  /** Backs the file up once per run; returns the backup path, or null when there was no file. */
  backup(path: string): string | null;
  upsertItem(item: ReceiptItem): void;
  dropItem(item: ReceiptItem): void;
}

type StepOf<K extends Step["op"]> = Extract<Step, { op: K }>;
type StepHandler<K extends Step["op"]> = (step: StepOf<K>, run: StepRun) => StepResult | Promise<StepResult>;

export function stepResult(step: Step, outcome: StepOutcome, detail?: string): StepResult {
  return { op: step.op, item: step.item, path: "path" in step ? step.path : undefined, outcome, detail };
}

function fileWrite(step: StepOf<"file_write">, run: StepRun): StepResult {
  const record = findFileItem(run.receipt, step.path);
  const current = fileSha256OrNull(step.path);
  const next = sha256(step.content);
  if (current === null) {
    writeTextAtomic(step.path, step.content);
    run.upsertItem({ kind: "file", item: step.item, path: step.path, sha256: next });
    return stepResult(step, "written");
  }
  if (record) {
    if (current !== record.sha256) return stepResult(step, "skipped_modified", "edited by hand since gbrain-dock wrote it");
    if (current === next) return stepResult(step, "unchanged");
    run.backup(step.path);
    writeTextAtomic(step.path, step.content);
    run.upsertItem({ ...record, sha256: next });
    return stepResult(step, "updated");
  }
  return stepResult(step, "skipped_foreign", "file exists and was not written by gbrain-dock; left as is");
}

function jsonSet(step: StepOf<"json_set">, run: StepRun): StepResult {
  const read = readJsonObject(step.path, { jsonc: step.jsonc });
  if (read.state === "invalid") return stepResult(step, "skipped_invalid", `not valid JSON (${read.error}); fix it by hand`);
  const text = readTextToRewrite(step.path);
  const doc = read.state === "ok" ? read.value : {};
  const current = getPointer(doc, step.pointer);
  const record = findJsonItem(run.receipt, step.path, step.pointer);
  let outcome: StepOutcome;
  if (current === undefined) outcome = record ? "updated" : "written";
  else if (record) {
    if (!isRecordedValue(record, current)) return stepResult(step, "skipped_modified", "entry edited by hand since gbrain-dock wrote it");
    if (jsonEqual(current, step.value)) return stepResult(step, "unchanged");
    outcome = "updated";
  } else return stepResult(step, "skipped_foreign", "entry exists and was not written by gbrain-dock; left as is");
  if (read.state === "ok") run.backup(step.path);
  setPointer(doc, step.pointer, step.value);
  writeJsonAtomic(step.path, doc, { indent: detectIndent(text), hasFinalNewline: text === null || text.endsWith("\n"), private: read.state === "missing" && step.item === ITEM_MCP });
  run.upsertItem({
    kind: "json",
    item: step.item,
    path: step.path,
    pointer: step.pointer,
    jsonc: step.jsonc,
    sha256: jsonDigest(step.value),
    previous: record?.previous,
    replaced: record?.replaced,
    createdFile: record?.createdFile ?? read.state === "missing",
  });
  return stepResult(step, outcome);
}

/** Replaces the user's own entry (the one gbrain-dock did not write) after backing the whole file up; nothing else in the file changes. */
function jsonReplace(step: StepOf<"json_replace">, run: StepRun): StepResult {
  const read = readJsonObject(step.path, { jsonc: step.jsonc });
  if (read.state === "invalid") return stepResult(step, "skipped_invalid", `not valid JSON (${read.error}); fix it by hand`);
  if (read.state === "missing") return stepResult(step, "skipped", "no file, so no entry of yours to replace");
  const current = getPointer(read.value, step.pointer);
  if (current === undefined) return stepResult(step, "skipped", "no entry of yours to replace");
  if (findJsonItem(run.receipt, step.path, step.pointer)) return stepResult(step, "skipped", "the entry is gbrain-dock's already");
  if (jsonEqual(current, step.value)) return stepResult(step, "unchanged");
  // Backup first: without a copy of the original nothing is written
  const backup = run.backup(step.path);
  if (!backup) return stepResult(step, "failed", "the backup could not be made; nothing was changed");
  const text = readTextToRewrite(step.path);
  setPointer(read.value, step.pointer, step.value);
  writeJsonAtomic(step.path, read.value, { indent: detectIndent(text), hasFinalNewline: text === null || text.endsWith("\n") });
  run.upsertItem({ kind: "json", item: step.item, path: step.path, pointer: step.pointer, jsonc: step.jsonc, sha256: jsonDigest(step.value), replaced: { backup } });
  return stepResult(step, "replaced", `your entry was saved in ${backup}`);
}

function blockUpsert(step: StepOf<"block_upsert">, run: StepRun): StepResult {
  const text = readTextToRewrite(step.path);
  const record = findBlockItem(run.receipt, step.path, step.id);
  const nextSha = sha256(normalizeBody(step.body));
  const found = text === null ? null : findBlock(text, step.id, step.style);
  if (found) {
    const currentSha = sha256(normalizeBody(found.body));
    if (record && currentSha !== record.sha256) return stepResult(step, "skipped_modified", "block edited by hand since gbrain-dock wrote it");
    if (!record && currentSha !== nextSha) return stepResult(step, "skipped_modified", "an gbrain-dock block without a receipt differs; left as is");
    if (currentSha === nextSha) {
      if (!record) run.upsertItem({ kind: "block", item: step.item, path: step.path, id: step.id, style: step.style, sha256: nextSha });
      return stepResult(step, "unchanged");
    }
    run.backup(step.path);
    writeTextAtomic(step.path, upsertBlock(text!, step.id, step.style, step.body));
    run.upsertItem({ ...record!, sha256: nextSha });
    return stepResult(step, "updated");
  }
  if (text !== null) run.backup(step.path);
  writeTextAtomic(step.path, upsertBlock(text ?? "", step.id, step.style, step.body), { private: text === null && step.item === ITEM_MCP });
  run.upsertItem({ kind: "block", item: step.item, path: step.path, id: step.id, style: step.style, sha256: nextSha, createdFile: text === null });
  return stepResult(step, "written");
}

function fileRemove(step: StepOf<"file_remove">, run: StepRun): StepResult {
  const record = findFileItem(run.receipt, step.path);
  if (!record) return stepResult(step, "skipped", "not in receipt");
  const current = fileSha256OrNull(step.path);
  if (current === null) {
    run.dropItem(record);
    return stepResult(step, "removed", "already gone");
  }
  if (current !== record.sha256) {
    run.dropItem(record);
    return stepResult(step, "kept_modified", "edited by hand; left in place and no longer managed");
  }
  if (record.adopted && existsSync(record.adopted.backup)) {
    const original = readFileSync(record.adopted.backup);
    run.backup(step.path);
    writeTextAtomic(step.path, original.toString("utf8"));
    run.dropItem(record);
    return stepResult(step, "restored", `restored from ${record.adopted.backup}`);
  }
  run.backup(step.path);
  rmSync(step.path, { force: true });
  run.dropItem(record);
  return stepResult(step, "removed");
}

/** {} or only empty objects, e.g. {"mcpServers": {}}. */
function isEmptyShell(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every(isEmptyShell);
}

function jsonRemove(step: StepOf<"json_remove">, run: StepRun): StepResult {
  const record = findJsonItem(run.receipt, step.path, step.pointer);
  if (!record) return stepResult(step, "skipped", "not in receipt");
  const read = readJsonObject(step.path, { jsonc: step.jsonc });
  if (read.state !== "ok") {
    run.dropItem(record);
    return read.state === "missing" ? stepResult(step, "removed", "file already gone") : stepResult(step, "kept_modified", "file is no longer valid JSON; left as is");
  }
  const current = getPointer(read.value, step.pointer);
  if (current === undefined) {
    run.dropItem(record);
    return stepResult(step, "removed", "entry already gone");
  }
  if (!isRecordedValue(record, current)) {
    run.dropItem(record);
    return stepResult(step, "kept_modified", "entry edited by hand; left in place and no longer managed");
  }
  run.backup(step.path);
  // The user's own entry comes back from its backup (replaced) or from the legacy copy in the receipt (previous)
  const original = originalEntryOf(record, step.pointer, step.jsonc);
  if (original !== undefined) setPointer(read.value, step.pointer, original);
  else deletePointer(read.value, step.pointer);
  // A file gbrain-dock created and nothing else lives in goes away, so disconnecting leaves the folder as it was.
  if (record.createdFile && isEmptyShell(read.value)) rmSync(step.path, { force: true });
  else {
    const before = readTextToRewrite(step.path);
    writeJsonAtomic(step.path, read.value, { indent: detectIndent(before), hasFinalNewline: before === null || before.endsWith("\n") });
  }
  run.dropItem(record);
  if (original !== undefined) return stepResult(step, "restored", record.replaced ? `your entry is back (from ${record.replaced.backup})` : undefined);
  return stepResult(step, "removed", record.replaced ? `the backup ${record.replaced.backup} is gone, so your entry could not be put back` : undefined);
}

function blockRemove(step: StepOf<"block_remove">, run: StepRun): StepResult {
  const record = findBlockItem(run.receipt, step.path, step.id);
  if (!record) return stepResult(step, "skipped", "not in receipt");
  const text = readTextToRewrite(step.path);
  const found = text === null ? null : findBlock(text, step.id, step.style);
  if (!found) {
    run.dropItem(record);
    return stepResult(step, "removed", "block already gone");
  }
  if (sha256(normalizeBody(found.body)) !== record.sha256) {
    run.dropItem(record);
    return stepResult(step, "kept_modified", "block edited by hand; left in place and no longer managed");
  }
  run.backup(step.path);
  const next = record.adopted ? text!.slice(0, found.start) + record.adopted.original + text!.slice(found.end) : removeBlock(text!, step.id, step.style);
  if (record.createdFile && !next.trim()) rmSync(step.path, { force: true });
  else writeTextAtomic(step.path, next);
  run.dropItem(record);
  return stepResult(step, record.adopted ? "restored" : "removed");
}

async function runOfficialStep(step: StepOf<"run">, run: StepRun): Promise<StepResult> {
  if (!run.runOfficial) return stepResult(step, "skipped", "no gbrain runner available");
  const runResult = await run.runOfficial(step.argv, step.maintenance, step.env);
  if (!runResult.ok) return stepResult(step, "failed", runResult.detail);
  if (run.plan.operation === "remove") {
    const officialItem = run.receipt.items.find((i) => i.kind === "official" && i.item === step.item);
    if (officialItem) run.dropItem(officialItem);
  } else run.upsertItem({ kind: "official", item: step.item, argv: step.argv, undoArgv: step.undoArgv, env: step.env });
  return stepResult(step, "ran", runResult.detail);
}

const stepHandlers: { [K in Step["op"]]: StepHandler<K> } = {
  skip: (step) => stepResult(step, "skipped", step.reason),
  file_write: fileWrite,
  json_set: jsonSet,
  block_upsert: blockUpsert,
  file_remove: fileRemove,
  json_remove: jsonRemove,
  json_replace: jsonReplace,
  block_remove: blockRemove,
  run: runOfficialStep,
};

export async function applyStep(step: Step, run: StepRun): Promise<StepResult> {
  const handler = stepHandlers[step.op] as StepHandler<Step["op"]>;
  return handler(step as never, run);
}
