// /database/*: check a PostgreSQL server, move the PGlite brain there, recover an interrupted move, go back.
// Every gbrain call runs as a queued job: the gbrain server is stopped meanwhile (PGlite has one writer).

import { startAction, withLogId, type Action } from "../core/action-log.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError, ok } from "../core/contract.ts";
import { databasePassword, forgetDatabasePassword, storeDatabasePassword } from "../core/database-secret.ts";
import { brainDir, inspectBrain } from "../core/brain.ts";
import { makeGbrainRunner, type GbrainRunner } from "../core/gbrain.ts";
import { parseAddress, passwordlessUrl, isThisComputer } from "../database/address.ts";
import { checkDatabase, databaseBytes, isTargetHalfSetUp, pagesSince } from "../database/checks.ts";
import { isSettingsUnreadable, lastAddress, listKeptCopies, noteDatabase, readDatabaseUrl } from "../database/kept-copies.ts";
import { moveBack, type BrainCounts } from "../database/move-back.ts";
import { readInventory } from "../database/move-back-inventory.ts";
import { MoveRefusal } from "../database/move-refusal.ts";
import { connectMovedBrain, keepOwedConnection } from "../database/move-back-connection.ts";
import { hasUnfinishedMoveBack, owedConnection, recoverMoveBack } from "../database/move-back-journal.ts";
import * as move from "../database/move.ts";
import { createFreshDatabase } from "../database/new-database.ts";
import type { DatabaseCheckAnswer, DatabaseRun, DatabaseView } from "../ui/types-database.ts";
import { body, type RouteHandler } from "./api-system.ts";
import { newBrainRoutes } from "./api-new-brain.ts";
import { privateServerRoutes, reasonCode } from "./api-private-server.ts";
import { isBrainDatabaseOff, isOwnServerUrl, isStoppedByUser, privateServerState } from "../database/private-server.ts";
import { lastServerFailure } from "../database/private-server-with-dock.ts";
import { WRITER_IS_HERE, writerOwner, type WriterOwner } from "../database/writer-owner.ts";
import { NOTHING_WAITS, type WaitingSaves } from "./waiting-saves.ts";
import { refuseWhileRecoveryWaits } from "../core/gbrain-update-marker.ts";

interface DatabaseDeps {
  requestCtx: (apply: boolean) => Ctx;
  /** Runs while the gbrain server is stopped. */
  runJob: <T>(label: string, run: () => Promise<T>) => Promise<T>;
  /** A new brain has no tokens: issue Dock's token (server still stopped) and reconnect the AI tools (after). */
  issueToken: (ctx: Ctx, runner: GbrainRunner) => Promise<void>;
  reconnectTools: (ctx: Ctx) => Promise<unknown>;
  /** Saves gbrain-dock's own server took and has not written yet (absent: none is known). */
  waitingSaves?: () => Promise<WaitingSaves>;
  runner?: (ctx: Ctx) => GbrainRunner;
  platform?: string;
}

const IDLE: DatabaseRun = { phase: "idle", step: null, error: null, refusal: null, loss: null, canContinue: null, keptFolder: null, stopReason: null, isSearchLimited: false };
const BUSY_PHASES = new Set<DatabaseRun["phase"]>(["moving", "movingBack", "recovering"]);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function databaseRoutes(deps: DatabaseDeps): Record<string, RouteHandler> {
  let run: DatabaseRun = IDLE;
  /** Held in memory until the move starts, so a check that is never followed by a move stores nothing. */
  let checked: { url: string; password: string; planHash: string; counts: move.MoveCounts } | null = null;
  const isSupported = (deps.platform ?? process.platform) !== "win32";
  const makeRunner = deps.runner ?? makeGbrainRunner;

  const readWriter = async (): Promise<WriterOwner> => {
    const ctx = deps.requestCtx(false);
    // A database the person turned off has no one to ask
    if (inspectBrain(ctx).engine !== "postgres" || isBrainDatabaseOff(ctx)) return WRITER_IS_HERE;
    const { database_url: url } = JSON.parse(readFileSync(join(brainDir(ctx), "config.json"), "utf8")) as { database_url: string };
    return writerOwner(ctx, url, databasePassword(ctx) ?? "");
  };

  const requireFree = () => {
    if (!isSupported) throw new DockError("bad_request", "moving to PostgreSQL is not available on Windows yet");
    if (BUSY_PHASES.has(run.phase)) throw new DockError("bad_request", "a move is already running");
  };

  /** Starts a job and answers at once; the screen follows GET /database. */
  const startInBackground = (phase: DatabaseRun["phase"], name: string, label: string, task: (ctx: Ctx, runner: GbrainRunner, action: Action) => Promise<void>, after?: () => Promise<unknown>) => {
    requireFree();
    run = { ...IDLE, phase };
    const ctx = deps.requestCtx(true);
    const action = startAction(ctx, `database.${name}`, {}, { secrets: () => [databasePassword(ctx)] });
    void deps.runJob(label, async () => {
      // The queue starts the server again after the task and before it answers
      try {
        return await task(ctx, makeRunner(ctx), action);
      } finally {
        run = { ...run, isWaitingServer: true };
      }
    }).then(() => (action.done(), after?.())).catch((error) => {
      const refusal = error instanceof MoveRefusal ? { reason: error.reason, values: error.values } : null;
      action.fail(error, { refusal: refusal?.reason });
      run = { ...run, phase: "failed", error: withLogId(messageOf(error), action.id), refusal };
    });
    return ok("database", "started", { started: true }, { apply: true });
  };

  /** Why an interrupted move cannot be continued, or null when it can. */
  const whyNotContinue = async (ctx: Ctx, runner: GbrainRunner): Promise<DatabaseRun["stopReason"]> => {
    const record = move.readMoveRecord(ctx);
    if (!record) return "writes";
    // Asked of the target itself: gbrain's own error names it only after a failed attempt
    if (await isTargetHalfSetUp(record.url, databasePassword(ctx) ?? "")) return "targetSchema";
    return (await move.hasWritesSince(runner, record.startedAt)) ? "writes" : null;
  };

  const connect = (ctx: Ctx, runner: GbrainRunner) => connectMovedBrain(ctx, { issueToken: () => deps.issueToken(ctx, runner), reconnectTools: () => deps.reconnectTools(ctx) });

  /** Once more after the job, with the server up again. */
  const reconnectAfterMove = async () => {
    const ctx = deps.requestCtx(true);
    if (owedConnection(ctx)) return;
    await deps.reconnectTools(ctx).catch((error: unknown) => keepOwedConnection(ctx, error)); // the move stays done
  };

  const onStep = (action: Action) => (step: move.MoveStep) => {
    action.step(step);
    run = { ...run, step };
  };

  const currentDatabase = (ctx: Ctx): string | null => {
    if (inspectBrain(ctx).engine !== "postgres") return null;
    const { database_url: url } = JSON.parse(readFileSync(join(brainDir(ctx), "config.json"), "utf8")) as { database_url?: string };
    return url ? (readDatabaseUrl(url)?.name ?? null) : null;
  };

  const ownServer = async (ctx: Ctx): Promise<Pick<DatabaseView, "isOwnServer" | "ownServerProblem" | "isOffByUser">> => {
    const name = currentDatabase(ctx);
    const state = name ? await privateServerState(ctx) : null;
    if (!state?.url || !isOwnServerUrl(ctx, `postgresql://x@${name}`)) return { isOwnServer: false, ownServerProblem: null, isOffByUser: false };
    const isOffByUser = !state.isRunning && isStoppedByUser(ctx);
    return { isOwnServer: true, isOffByUser, ownServerProblem: state.isRunning || isOffByUser ? null : reasonCode(lastServerFailure() ?? (state.isProgramThere ? "" : "program is gone")) };
  };

  /** gbrain's own record of the move; asked only when there is one, it needs no database lock. */
  const view = async (): Promise<DatabaseView> => {
    const ctx = deps.requestCtx(false);
    const record = move.readMoveRecord(ctx);
    const brain = inspectBrain(ctx);
    let status: move.GbrainMoveStatus | null = null;
    let statusError: string | null = null;
    if (record && !BUSY_PHASES.has(run.phase)) {
      try {
        status = await move.moveStatus(makeRunner(ctx));
      } catch (error) {
        // Shown under the engine: the rest of the section stays usable
        statusError = messageOf(error);
      }
    }
    return {
      isSupported,
      engine: brain.engine,
      isSettingsUnreadable: isSettingsUnreadable(ctx, brainDir(ctx)),
      run,
      statusError,
      isInterrupted: !!status && move.isInterrupted(status),
      // gbrain keeps the original until the person deletes it, so a finished move can still be undone
      canGoBack: status?.state === "graduated" && brain.engine === "postgres",
      owedConnection: owedConnection(ctx),
      currentDatabase: currentDatabase(ctx),
      ...(await ownServer(ctx)),
      lastAddress: lastAddress(ctx),
      result: record?.result ?? null,
    };
  };

  /** The plan of a move into Dock's own server, kept for POST /database/move like a checked address. */
  const offerMove = async (ctx: Ctx, url: string, password: string) => {
    const plan = await deps.runJob("check the move to PostgreSQL", () => move.planAfterSync(makeRunner(ctx), url, password));
    checked = plan.blockers.length ? null : { url, password, planHash: plan.planHash, counts: plan.counts };
    return plan;
  };

  return {
    ...privateServerRoutes({ requestCtx: deps.requestCtx, offerMove }),
    ...newBrainRoutes(deps),
    "GET /database": async () => ok("database", "status", await view()),
    "POST /database/check": async (req) => {
      requireFree();
      const request = await body<{ address: unknown; password?: string }>(req);
      const ctx = deps.requestCtx(true);
      if (inspectBrain(ctx).engine !== "pglite") throw new DockError("bad_request", "only a brain in the built-in database can be moved");
      // A second server's password would replace the one an interrupted move needs to continue
      if (move.readMoveRecord(ctx) && move.isInterrupted(await move.moveStatus(makeRunner(ctx)))) {
        throw new DockError("bad_request", "a move was interrupted: continue or cancel it first");
      }
      forgetDatabasePassword(ctx);
      const address = parseAddress(request.address);
      const password = String(request.password ?? "");
      const answer: DatabaseCheckAnswer = { checks: await checkDatabase(address, password), plan: null, user: address.user, isThisComputer: isThisComputer(address.host) };
      checked = null;
      if (answer.checks.every((check) => check.isOk)) {
        const url = passwordlessUrl(address);
        answer.plan = await deps.runJob("check the move to PostgreSQL", () => move.planAfterSync(makeRunner(ctx), url, password));
        if (!answer.plan.blockers.length) checked = { url, password, planHash: answer.plan.planHash, counts: answer.plan.counts };
      }
      return ok("database", "status", answer);
    },
    "GET /database/writer": async () => ok("database", "read", await readWriter()),
    "GET /database/waiting-saves": async () => {
      const waiting = (await deps.waitingSaves?.()) ?? NOTHING_WAITS;
      // Saves that wait for the computer that made the brain have their own notice
      return ok("database", "read", waiting.count && (await readWriter()).isOwnedElsewhere ? NOTHING_WAITS : waiting);
    },
    "GET /database/pages-since-move": async () => {
      const ctx = deps.requestCtx(false);
      const finishedAt = move.readMoveRecord(ctx)?.finishedAt;
      // A move made by an earlier version left no time to count from: said as unknown, never guessed
      if (!finishedAt) return ok("database", "read", { pages: null });
      const url = (JSON.parse(readFileSync(join(brainDir(ctx), "config.json"), "utf8")) as { database_url: string }).database_url;
      return ok("database", "read", { pages: await pagesSince(url, databasePassword(ctx) ?? "", finishedAt) });
    },
    // Beside the one already filled: that one is kept as it is
    "POST /database/new-database": async (req) => {
      requireFree();
      const request = await body<{ address: unknown; password?: string }>(req);
      const ctx = deps.requestCtx(true);
      const address = parseAddress(request.address);
      const made = await createFreshDatabase(address, String(request.password ?? ""), ctx.now());
      // Listed even when the move never follows: it stays on the server
      if (made.isCreated) noteDatabase(ctx, passwordlessUrl({ ...address, database: made.database }));
      return ok("database", "applied", made, { apply: true });
    },
    "GET /database/kept": async () => {
      const ctx = deps.requestCtx(false);
      return ok("database", "read", await listKeptCopies(ctx, brainDir(ctx), databasePassword(ctx) ?? ""));
    },
    // The one blocker Dock can clear itself: gbrain's health check fails on pages that have no links yet
    "POST /database/link-pages": async () => {
      requireFree();
      const ctx = deps.requestCtx(true);
      await deps.runJob("link pages", async () => {
        const result = await makeRunner(ctx).run(["extract", "links", "--source", "db"], { timeoutMs: 30 * 60 * 1000 });
        if (result.exitCode !== 0) throw new DockError("internal", "gbrain could not link the pages");
      });
      return ok("database", "applied", { isDone: true }, { apply: true });
    },
    "POST /database/move": async (req) => {
      const { planHash } = await body<{ planHash: string }>(req);
      if (!checked || checked.planHash !== planHash) throw new DockError("bad_request", "check the server again first");
      const { url, password, counts } = checked;
      return startInBackground("moving", "move", "move the brain to PostgreSQL", async (ctx, runner, action) => {
        action.note("before", { ...counts });
        await storeDatabasePassword(ctx, password);
        noteDatabase(ctx, url);
        try {
          const moved = await move.startMove(ctx, runner, url, planHash, onStep(action));
          action.note("after", { ...moved.after, samplesMatching: moved.samplesMatching, samplesTotal: moved.samplesTotal });
        } catch (error) {
          // Kept while the brain is on PostgreSQL already, or the move can still be continued
          if (inspectBrain(ctx).engine !== "postgres" && !move.isInterrupted(await move.moveStatus(runner))) forgetDatabasePassword(ctx);
          throw error;
        }
        const bytes = await databaseBytes(url, password).catch(() => null); // only the listed size is lost
        move.noteAfterMove(ctx, () => noteDatabase(ctx, url, bytes));
        run = { ...run, phase: "done" };
      });
    },
    "POST /database/inspect": async () =>
      startInBackground("recovering", "inspect", "look at the interrupted move", async (ctx, runner) => {
        const stopReason = await whyNotContinue(ctx, runner);
        run = { ...IDLE, canContinue: !stopReason, stopReason };
      }),
    "POST /database/continue": async () =>
      startInBackground("moving", "continue", "continue the move to PostgreSQL", async (ctx, runner, action) => {
        // Asked again here: something may have changed since the screen was drawn
        const stopReason = await whyNotContinue(ctx, runner);
        if (stopReason) {
          run = { ...IDLE, canContinue: false, stopReason };
          return;
        }
        await move.continueMove(ctx, runner, onStep(action));
        run = { ...run, phase: "done" };
      }),
    // The person read what going back would drop and stays: only the question goes away, gbrain is not called
    "POST /database/keep": async () => {
      requireFree();
      run = IDLE;
      return ok("database", "applied", { isDone: true }, { apply: true });
    },
    "GET /database/left-behind": async () => {
      const ctx = deps.requestCtx(false);
      const folder = brainDir(ctx);
      const { database_url: databaseUrl } = JSON.parse(readFileSync(join(folder, "config.json"), "utf8")) as { database_url?: string };
      if (!databaseUrl) throw new DockError("bad_request", "the brain is not on PostgreSQL");
      const { leftBehind, confirmation, hasOutsideFolders } = await readInventory(databaseUrl, databasePassword(ctx) ?? "", folder);
      return ok("database", "read", { leftBehind, confirmation, hasOutsideFolders });
    },
    // Keeps what is in PostgreSQL now (unlike go-back): export, rebuild the built-in database, compare, then switch
    "POST /database/move-back": async (req) => {
      requireFree();
      const { confirmation } = await body<{ confirmation?: string | null }>(req);
      // Undone first: the check below would read a half-made brain
      const jobCtx = deps.requestCtx(true);
      refuseWhileRecoveryWaits(jobCtx);
      if (hasUnfinishedMoveBack(jobCtx)) await deps.runJob("undo an unfinished restore or move", () => recoverMoveBack(jobCtx));
      const isOnPostgres = inspectBrain(deps.requestCtx(false)).engine === "postgres";
      if (!isOnPostgres) throw new DockError("bad_request", "the brain is not on PostgreSQL");
      return startInBackground("movingBack", "move-back", "move the brain back to the built-in database", async (ctx, runner, action) => {
        const folder = brainDir(ctx);
        const { database_url: databaseUrl } = JSON.parse(readFileSync(join(folder, "config.json"), "utf8")) as { database_url: string };
        const size = await databaseBytes(databaseUrl, databasePassword(ctx) ?? "");
        noteDatabase(ctx, databaseUrl, size);
        // After the comparison on purpose: a failed copy must not have replaced the stored token
        const onSwitched = async () => {
          move.forgetMoveRecord(ctx);
          // Now, not after the job: re-embedding may take hours and can be cut off
          await connect(ctx, runner);
        };
        const onCounts = (stage: string, counts: BrainCounts) => action.note(stage, { ...counts });
        const moved = await moveBack(ctx, runner, { brainDir: folder, databaseBytes: size, confirmation, onSwitched, onCounts }, (step) => {
          action.step(step);
          run = { ...run, step };
        });
        run = { ...IDLE, phase: "done", keptFolder: moved.asideDir, isSearchLimited: moved.isSearchLimited };
      }, reconnectAfterMove);
    },
    "POST /database/connect": async () => {
      requireFree();
      const ctx = deps.requestCtx(true);
      const isDone = await deps.runJob("connect the moved brain", () => connect(ctx, makeRunner(ctx)));
      return ok("database", "applied", { isDone }, { apply: true });
    },
    // Cancel an interrupted move, or go back after a finished one
    "POST /database/go-back": async (req) => {
      const { expect } = await body<{ expect?: string }>(req);
      return startInBackground("recovering", "go-back", "go back to the built-in database", async (ctx, runner) => {
        const loss = await move.rollbackMove(ctx, runner, expect);
        if (!loss) forgetDatabasePassword(ctx);
        run = { ...IDLE, loss };
      });
    },
  };
}
