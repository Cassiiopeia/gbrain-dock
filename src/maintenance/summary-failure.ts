// Why a session summary failed and what the job does about it: the cause is sorted into a kind with a plain-language
// action; a run that meets the same model-side problem again and again stops early (the breaker); a session that fails
// on its own text several times is left alone until its text changes or the user starts a summary by hand.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import type { FailureKind } from "../core/failure-reason.ts";
import { writeTextAtomic } from "../core/fsutil.ts";

/** Consecutive failures of one kind that end the run; 0 means the kind never ends a run. */
const STOP_AFTER: Record<FailureKind, number> = { key: 1, connection: 3, server: 3, timeout: 3, empty: 0, other: 0 };

/** Attempts on one unchanged session before the job stops retrying it by itself. */
export const MAX_SESSION_ATTEMPTS = 3;

/** Whether a failure of this kind says nothing about the session's own text (the model side was the problem). */
export function isModelSide(kind: FailureKind): boolean {
  return kind === "key" || kind === "connection" || kind === "server";
}

/** Counts consecutive failures of one kind; a success or a different kind starts over. */
export class FailureBreaker {
  private kind: FailureKind | null = null;
  private count = 0;

  success(): void {
    this.kind = null;
    this.count = 0;
  }

  /** True when this failure ends the run. */
  failure(kind: FailureKind): boolean {
    this.count = kind === this.kind ? this.count + 1 : 1;
    this.kind = kind;
    const limit = STOP_AFTER[kind];
    return limit > 0 && this.count >= limit;
  }
}

interface SessionFailure {
  hash: string;
  attempts: number;
  kind: FailureKind;
  at: string;
}

export type FailureLedger = Record<string, SessionFailure>;

function ledgerPath(ctx: Ctx): string {
  return join(ctx.stateDir, "summary-failures.json");
}

export function readFailureLedger(ctx: Ctx): FailureLedger {
  if (!existsSync(ledgerPath(ctx))) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(ledgerPath(ctx), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as FailureLedger) : {};
  } catch {
    // A damaged file only means every session gets its attempts again.
    return {};
  }
}

export function writeFailureLedger(ctx: Ctx, ledger: FailureLedger): void {
  writeTextAtomic(ledgerPath(ctx), JSON.stringify(ledger));
}

/** True when this exact text already failed enough times on its own. */
export function isGivenUp(ledger: FailureLedger, id: string, hash: string): boolean {
  const entry = ledger[id];
  return entry !== undefined && entry.hash === hash && entry.attempts >= MAX_SESSION_ATTEMPTS;
}

/** Notes a failure caused by the session's own text; model-side failures are not charged to the session. */
export function recordSessionFailure(ledger: FailureLedger, id: string, hash: string, kind: FailureKind, at: Date): void {
  if (isModelSide(kind)) return;
  const attempts = ledger[id]?.hash === hash ? ledger[id].attempts + 1 : 1;
  ledger[id] = { hash, attempts, kind, at: at.toISOString() };
}

export function clearSessionFailure(ledger: FailureLedger, id: string): void {
  delete ledger[id];
}
