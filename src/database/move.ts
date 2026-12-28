// Moving the brain from PGlite to PostgreSQL with gbrain's own "migrate" command, and the way back.
// Dock copies no data itself: it plans, runs, compares and recovers.

import { m } from "../core/i18n.ts";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError } from "../core/contract.ts";
import { writeTextAtomic } from "../core/fsutil.ts";
import type { GbrainRun, GbrainRunner } from "../core/gbrain.ts";
import { errorMessage } from "../core/errors.ts";
import { makeAppLog } from "../core/app-log.ts";

const URL_VARIABLE = "GBRAIN_DOCK_TARGET_URL";
const MOVE_TIMEOUT_MS = 6 * 60 * 60 * 1000;
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const SAMPLE_COUNT = 5;
const FINISHED_STATES = new Set(["none", "graduated", "rolled_back", "abandoned"]);

/** Progress steps of gbrain in screen order. */
export const MOVE_STEPS = ["quiesce", "drain", "schema", "copy", "indexes", "verify", "cutover", "flip", "doctor"] as const;
export type MoveStep = (typeof MOVE_STEPS)[number];

export interface MoveCounts {
  pages: number;
  facts: number;
  links: number;
}

export interface SearchSample {
  query: string;
  slugs: string[];
}

export interface MovePlan {
  planHash: string;
  counts: MoveCounts;
  seconds: number;
  /** Reasons gbrain would refuse, in its own words. */
  blockers: string[];
}

export interface MoveResult {
  before: MoveCounts;
  after: MoveCounts;
  samplesMatching: number;
  samplesTotal: number;
}

/** What Dock remembers about a move, so a restart still knows what was compared and when it began. */
export interface MoveRecord {
  startedAt: string;
  url: string;
  before: MoveCounts;
  samples: SearchSample[];
  result: MoveResult | null;
  /** When the copy was complete: later writes exist only in PostgreSQL. */
  finishedAt?: string;
}

export interface GbrainMoveStatus {
  state: string;
  isRunning: boolean;
}

const recordPath = (ctx: Ctx) => join(ctx.stateDir, "database-move.json");

export function readMoveRecord(ctx: Ctx): MoveRecord | null {
  if (!existsSync(recordPath(ctx))) return null;
  try {
    return JSON.parse(readFileSync(recordPath(ctx), "utf8")) as MoveRecord;
  } catch {
    return null; // an unreadable record only loses the comparison, gbrain keeps its own state
  }
}

export const writeMoveRecord = (ctx: Ctx, record: MoveRecord) => writeTextAtomic(recordPath(ctx), JSON.stringify(record, null, 2));
export const forgetMoveRecord = (ctx: Ctx) => rmSync(recordPath(ctx), { force: true });

function failure(run: GbrainRun): DockError {
  const text = `${run.stderr}\n${run.stdout}`;
  const line = /^Error \[[a-z_]+\]: .*$/m.exec(text)?.[0] ?? (run.json as { message?: string } | null)?.message;
  return new DockError("internal", line ?? (run.timedOut ? "gbrain did not answer in time" : `gbrain ended with code ${run.exitCode}`));
}

async function json<T>(runner: GbrainRunner, args: string[], env: Record<string, string> = {}): Promise<T> {
  const run = await runner.run(args, { env });
  if (run.exitCode !== 0 || run.json === null) throw failure(run);
  return run.json as T;
}

type TableRows = { relation: string; rows: number }[];

function countsOf(tables: TableRows): MoveCounts {
  const rows = (name: string) => tables.find((table) => table.relation === name)?.rows ?? 0;
  return { pages: rows("pages"), facts: rows("facts"), links: rows("links") };
}

export async function planMove(runner: GbrainRunner, url: string, password?: string): Promise<MovePlan> {
  const answer = await json<{ plan: { planHash: string; tables: TableRows; estimateSeconds: { total: number }; blockers: { detail?: string; kind: string }[] } }>(
    runner, ["migrate", "--to", "postgres", "--url-env", URL_VARIABLE, "--plan", "--json"], { [URL_VARIABLE]: url, ...(password ? { PGPASSWORD: password } : {}) });
  const { plan } = answer;
  return { planHash: plan.planHash, counts: countsOf(plan.tables), seconds: plan.estimateSeconds.total, blockers: plan.blockers.map((blocker) => blocker.detail ?? blocker.kind) };
}

const SYNC_BLOCKER = "sync_freshness";

/**
 * gbrain refuses to move while a folder source was never synced, which is how every brain comes back from
 * PostgreSQL. Syncing is what maintenance does anyway, so it is done here and the plan asked again.
 */
export async function planAfterSync(runner: GbrainRunner, url: string, password: string): Promise<MovePlan> {
  const plan = await planMove(runner, url, password);
  if (!plan.blockers.some((blocker) => blocker.includes(SYNC_BLOCKER))) return plan;
  const { sources } = await json<{ sources: { id: string; local_path: string | null }[] }>(runner, ["sources", "list", "--json"]);
  // gbrain answers "not applicable" for the folders it owns itself; the new plan tells what is still wrong
  for (const source of sources) if (source.local_path) await runner.run(["sync", "--source", source.id, "--no-pull"], { timeoutMs: MOVE_TIMEOUT_MS, idleTimeoutMs: IDLE_TIMEOUT_MS });
  return planMove(runner, url, password);
}

/** Keyword search of a few page titles: the same question is asked again after the move. */
export async function takeSamples(runner: GbrainRunner, queries?: string[]): Promise<SearchSample[]> {
  const titles = queries ?? (await json<{ title: string }[]>(runner, ["call", "list_pages", JSON.stringify({ limit: SAMPLE_COUNT, sort: "updated_desc" })])).map((page) => page.title);
  const samples: SearchSample[] = [];
  for (const query of titles) {
    const hits = await json<{ slug: string }[]>(runner, ["call", "search", JSON.stringify({ query, limit: SAMPLE_COUNT })]);
    samples.push({ query, slugs: hits.map((hit) => hit.slug) });
  }
  return samples;
}

const sameSlugs = (a: string[], b: string[]) => a.length === b.length && a.every((slug) => b.includes(slug));

function watchSteps(onStep: (step: MoveStep) => void): (text: string) => void {
  return (text) => {
    for (const match of text.matchAll(/\[migrate\.graduation\.([a-z_]+)\./g)) {
      const step = MOVE_STEPS.find((known) => known === match[1]);
      if (step) onStep(step);
    }
  };
}

/** For what is only noted once the brain is on PostgreSQL. */
export function noteAfterMove(ctx: Ctx, write: () => void): void {
  try {
    write();
  } catch (error) {
    // The move itself is done: a note that no longer fits on the disk must not report it as failed
    makeAppLog(ctx).info("database", `moved, but a note about it was not written: ${errorMessage(error)}`);
  }
}

/** Runs a move (new or continued) and compares what arrived with what was there. */
async function runAndCompare(ctx: Ctx, runner: GbrainRunner, args: string[], env: Record<string, string>, onStep: (step: MoveStep) => void): Promise<MoveResult> {
  const run = await runner.run([...args, "--json"], { env, timeoutMs: MOVE_TIMEOUT_MS, idleTimeoutMs: IDLE_TIMEOUT_MS, onChunk: watchSteps(onStep) });
  const receipt = (run.json as { receipt?: { tables: TableRows } } | null)?.receipt;
  if (run.exitCode !== 0 || !receipt) throw failure(run);
  const record = readMoveRecord(ctx);
  const after = countsOf(receipt.tables);
  // The move is done at this point: a search that fails now only leaves nothing to compare
  const samples = record
    ? await takeSamples(runner, record.samples.map((sample) => sample.query)).catch((error: unknown) => {
        makeAppLog(ctx).info("database", `moved, but the sample search failed: ${errorMessage(error)}`);
        return [];
      })
    : [];
  const samplesMatching = samples.filter((sample, index) => sameSlugs(sample.slugs, record!.samples[index]!.slugs)).length;
  const result: MoveResult = { before: record?.before ?? after, after, samplesMatching, samplesTotal: samples.length };
  if (record) noteAfterMove(ctx, () => writeMoveRecord(ctx, { ...record, result, finishedAt: ctx.now().toISOString() }));
  return result;
}

export async function startMove(ctx: Ctx, runner: GbrainRunner, url: string, planHash: string, onStep: (step: MoveStep) => void): Promise<MoveResult> {
  const plan = await planMove(runner, url);
  if (plan.planHash !== planHash) throw new DockError("bad_request", m("refused.changedSinceCheck"));
  writeMoveRecord(ctx, { startedAt: ctx.now().toISOString(), url, before: plan.counts, samples: await takeSamples(runner), result: null });
  return runAndCompare(ctx, runner, ["migrate", "--to", "postgres", "--url-env", URL_VARIABLE, "--yes", "--expect", planHash], { [URL_VARIABLE]: url }, onStep);
}

export async function moveStatus(runner: GbrainRunner): Promise<GbrainMoveStatus> {
  const status = await json<{ state: string; liveRun: unknown }>(runner, ["migrate", "--status", "--json"]);
  return { state: status.state, isRunning: !!status.liveRun };
}

export const isInterrupted = (status: GbrainMoveStatus) => !status.isRunning && !FINISHED_STATES.has(status.state);

/** Whether the old brain was written to after the move began: then continuing fails or loses that write. */
export async function hasWritesSince(runner: GbrainRunner, since: string): Promise<boolean> {
  const facts = await json<{ total: number }>(runner, ["call", "recall", JSON.stringify({ since })]);
  if (facts.total > 0) return true;
  const [newest] = await json<{ updated_at: string }[]>(runner, ["call", "list_pages", JSON.stringify({ limit: 1, sort: "updated_desc" })]);
  return !!newest && Date.parse(newest.updated_at) > Date.parse(since);
}

export const continueMove = (ctx: Ctx, runner: GbrainRunner, onStep: (step: MoveStep) => void) => runAndCompare(ctx, runner, ["migrate", "--resume"], {}, onStep);

export interface RollbackLoss {
  planHash: string;
  /** gbrain's sentence naming what would be lost. */
  message: string;
}

/**
 * Back to the built-in database (also "cancel" of an interrupted move). Writes made on PostgreSQL since
 * the move are only dropped when the person confirmed exactly this loss (expect).
 */
export async function rollbackMove(ctx: Ctx, runner: GbrainRunner, expect?: string): Promise<RollbackLoss | null> {
  const run = await runner.run(["migrate", "--rollback-to-source", ...(expect ? ["--yes", "--expect", expect] : []), "--json"], { timeoutMs: MOVE_TIMEOUT_MS, idleTimeoutMs: IDLE_TIMEOUT_MS });
  if (run.exitCode === 0) {
    forgetMoveRecord(ctx);
    return null;
  }
  const text = `${run.stdout}\n${run.stderr}`;
  const planHash = /--expect[ "=,]+([0-9a-f]{8,})/.exec(text)?.[1];
  if (run.exitCode === 3 && planHash) {
    const message = (run.json as { why?: string; user_message?: string } | null)?.why ?? (run.json as { user_message?: string } | null)?.user_message ?? "";
    return { planHash, message };
  }
  throw failure(run);
}
