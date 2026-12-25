// /database/private: Dock's own PostgreSQL from the screen. Setting it up runs in the background with progress and
// can be cancelled (the download continues where it stopped); it ends with the plan of the move, never a password.

import { errorMessage } from "../core/errors.ts";
import { recorded, startAction, type Action } from "../core/action-log.ts";
import { makeAppLog } from "../core/app-log.ts";
import { inspectBrain } from "../core/brain.ts";
import { applyConfigPatch } from "../commands/config.ts";
import type { Ctx } from "../core/context.ts";
import { DockError, ok } from "../core/contract.ts";
import { tlsFetch } from "../core/download.ts";
import { getSecret } from "../core/secrets.ts";
import { findLocalServers } from "../database/local-servers.ts";
import { checkDatabase, databaseBytes } from "../database/checks.ts";
import { createFreshDatabase } from "../database/new-database.ts";
import { privateServerState, setUpPrivateServer, startPrivateServer } from "../database/private-server.ts";
import { noteUserStop } from "../database/private-server-with-dock.ts";
import { isPrivateServerOffered, NEEDED_BYTES, POSTGRES } from "../database/private-server-release.ts";
import { parseAddress, passwordlessUrl } from "../database/address.ts";
import { readDatabaseUrl } from "../database/kept-copies.ts";
import { CANNOT_BE_READ, DAMAGED_DATABASE, isDamagedDatabase } from "../database/private-server-swap.ts";
import type { PrivateServerRun, PrivateServerView } from "../ui/types-database.ts";
import type { RouteHandler } from "./api-system.ts";

export interface PrivateRouteDeps {
  requestCtx: (apply: boolean) => Ctx;
  /** Plans the move to this address and remembers it for POST /database/move. */
  offerMove: (ctx: Ctx, url: string, password: string) => Promise<NonNullable<PrivateServerRun["plan"]>>;
}

/** What the screen has a sentence for; the message itself goes to the log. */
const REASONS: [NonNullable<PrivateServerRun["error"]>, RegExp][] = [
  ["damaged", DAMAGED_DATABASE],
  ["gone", /program is gone/],
  ["password", /secret store/],
  ["library", /may not be loaded/],
  ["runtime", /Visual C\+\+ runtime/],
  ["folder", /letters outside the Windows system language/],
  ["space", /not enough free space/],
  ["changed", /sha256/],
  ["busy", /another GBrain-Dock command/],
  ["network", /download|cannot reach|fetch|ENOTFOUND|ECONN|ETIMEDOUT|Unable to connect|timed out/i],
  ["unreadable", CANNOT_BE_READ],
];

/** Refusals known by their code: their sentence is worded in the app's language, so its words tell nothing. */
const CODE_REASONS: Record<string, NonNullable<PrivateServerRun["error"]>> = {
  not_enough_disk_space: "space",
  download_unreachable: "network",
  download_failed: "network",
  download_interrupted: "network",
};

export function reasonCode(error: unknown): NonNullable<PrivateServerRun["error"]> {
  const known = error instanceof DockError ? CODE_REASONS[error.code] : undefined;
  if (known) return known;
  const message = errorMessage(error);
  return REASONS.find(([code, pattern]) => (code === "damaged" ? isDamagedDatabase(message) : pattern.test(message)))?.[0] ?? "other";
}

const IDLE: PrivateServerRun = { phase: "idle", step: null, percent: null, error: null, plan: null };

export function privateServerRoutes(deps: PrivateRouteDeps): Record<string, RouteHandler> {
  let run: PrivateServerRun = IDLE;
  let cancel: AbortController | null = null;

  /** The address to move to: the server's database, or a fresh one beside it when that one is filled. */
  const emptyDatabase = async (ctx: Ctx, url: string, password: string): Promise<string> => {
    const read = readDatabaseUrl(url)!;
    const address = parseAddress({ host: read.host, port: Number(read.port), database: read.database, user: read.user, tls: "off" });
    if ((await checkDatabase(address, password)).every((check) => check.isOk)) return url;
    const made = await createFreshDatabase(address, password, ctx.now());
    if (!made.isCreated) throw new DockError("internal", "a new database could not be made in Dock's server");
    return passwordlessUrl({ ...address, database: made.database });
  };

  const setUp = async (ctx: Ctx, signal: AbortSignal, action: Action) => {
    // A cancelled run may still be ending while the next one works: only the current one says where things stand
    const report = (next: PrivateServerRun) => void (signal.aborted || (run = next));
    const real = await tlsFetch(ctx);
    const fetch = ((input: string, init?: RequestInit) => real(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal })) as typeof real;
    const server = await setUpPrivateServer(
      ctx,
      ({ phase, pct }) => {
        const step = phase.includes("unpack") ? "unpack" : phase.includes("new database") ? "prepare" : "download";
        action.step(step);
        report({ ...run, step, percent: pct });
      },
      { fetch, signal },
    );
    noteUserStop(ctx);
    signal.throwIfAborted();
    report({ ...run, step: "prepare", percent: null });
    const password = (await getSecret(ctx, "private-server-password"))!;
    const url = inspectBrain(ctx).engine === "postgres" ? server.url : await emptyDatabase(ctx, server.url, password);
    await databaseBytes(url, password); // the server answers before the plan is shown
    // With no brain yet there is nothing to move: the first setup makes the new one here
    if (!inspectBrain(ctx).initialized) {
      if (!signal.aborted) applyConfigPatch(ctx, { database: { newBrain: "private" } });
      return report({ ...IDLE, phase: "ready" });
    }
    // "Try again" for a brain already here: the server is installed and running again, nothing to move
    if (inspectBrain(ctx).engine === "postgres") return report(IDLE);
    report({ ...IDLE, phase: "ready", plan: await deps.offerMove(ctx, url, password) });
  };

  return {
    "GET /database/private": async () => {
      const ctx = deps.requestCtx(false);
      const isOffered = isPrivateServerOffered();
      const state = isOffered ? await privateServerState(ctx) : null;
      const view: PrivateServerView = {
        isOffered,
        canMoveLater: process.platform !== "win32",
        isSetUp: !!state?.isSetUp,
        isRunning: !!state?.isRunning,
        downloadBytes: POSTGRES.zipBytes,
        diskBytes: NEEDED_BYTES,
        servers: await findLocalServers(state?.url ? Number(new URL(state.url).port) : null),
        run,
      };
      return ok("database", "status", view);
    },
    "POST /database/private/setup": async () => {
      if (!isPrivateServerOffered()) throw new DockError("bad_request", "Dock cannot set up PostgreSQL on this system yet");
      if (run.phase === "installing") throw new DockError("bad_request", "it is already being set up");
      // A built-in brain cannot be moved on Windows: installing a server beside it would lead nowhere
      const brain = inspectBrain(deps.requestCtx(false));
      if (process.platform === "win32" && brain.initialized && brain.engine === "pglite") throw new DockError("bad_request", "moving to PostgreSQL is not available on Windows yet");
      cancel = new AbortController();
      const { signal } = cancel;
      run = { ...IDLE, phase: "installing", step: "download" };
      const started = deps.requestCtx(true);
      const action = startAction(started, "database.private-setup");
      void setUp(started, signal, action).then(() => action.done()).catch((error: unknown) => {
        action.fail(signal.aborted ? "cancelled by the person" : error);
        const ctx = deps.requestCtx(false);
        makeAppLog(ctx).error("database", errorMessage(error));
        if (!signal.aborted) run = { ...IDLE, phase: "failed", error: reasonCode(error) };
      });
      return ok("database", "started", { started: true }, { apply: true });
    },
    // "Try again" when the database did not come up with Dock
    "POST /database/private/start": async () => {
      const ctx = deps.requestCtx(true);
      await recorded(ctx, "database.private-start", {}, () => startPrivateServer(ctx));
      noteUserStop(ctx);
      return ok("database", "applied", { isDone: true }, { apply: true });
    },
    "POST /database/private/use-builtin": async () => {
      applyConfigPatch(deps.requestCtx(true), { database: { newBrain: "builtin" } });
      return ok("database", "applied", { isDone: true }, { apply: true });
    },
    "POST /database/private/cancel": async () => {
      cancel?.abort();
      run = IDLE;
      return ok("database", "applied", { isDone: true }, { apply: true });
    },
  };
}
