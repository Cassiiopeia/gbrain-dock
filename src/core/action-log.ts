// gbrain-dock.log: one id per job (database move, backup, restore, setup, uninstall, update, CLI --apply), so an export
// alone says which step ran, how long it took, the row counts and why it ended. Counts and reasons only: no file or
// conversation content. A start line without an end line means the process stopped in the middle.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { makeAppLog } from "./app-log.ts";
import type { Ctx } from "./context.ts";
import { m } from "./i18n.ts";

export type LogValues = Record<string, unknown>;

export interface Action {
  readonly id: string;
  /** Ends the running step (with its duration) and starts the next one */
  step(name: string): void;
  note(label: string, values?: LogValues): void;
  done(values?: LogValues): void;
  fail(error: unknown, values?: LogValues): void;
}

type ActionCtx = Pick<Ctx, "stateDir" | "home">;
type Secrets = () => (string | null | undefined)[];

const REASON_LIMIT = 400;

const actorOfRequest = new AsyncLocalStorage<string>();
let processActor = "app";

/** Who asked: "screen", "setup", "cli:<command>", or "app" for what the program does by itself. */
export const currentActor = (): string => actorOfRequest.getStore() ?? processActor;
export const setProcessActor = (actor: string): void => void (processActor = actor);
export const runAsActor = <T>(actor: string, task: () => T): T => actorOfRequest.run(actor, task);

const format = (values: LogValues) =>
  Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null && typeof value !== "object")
    .map(([key, value]) => ` ${key}=${/[\s"=]/.test(String(value)) ? JSON.stringify(value) : String(value)}`)
    .join("");

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, REASON_LIMIT);

/** A failure message on screen, with the id its log lines carry. */
export const withLogId = (message: string, id: string): string => `${message} (${m("log.jobId", { id })})`;

/** A log that cannot be written never changes what the job does. */
export function writeLogLine(ctx: ActionCtx, level: "info" | "error", source: string, message: string, secrets?: Secrets): void {
  try {
    // Removed logs (uninstall) are not created again just to log; only a job's first line may create them
    if (!existsSync(join(ctx.stateDir, "logs")) && !message.includes(" start by=")) return;
    makeAppLog(ctx, secrets)[level](source, message);
  } catch {
    // the job goes on without this line
  }
}

/** One line for something done at once (a key, an invite, a connected tool): who asked and what, never a secret. */
export const recordEvent = (ctx: ActionCtx, source: string, message: string): void => writeLogLine(ctx, "info", source, `by=${currentActor()} ${message}`);

/** `id` continues a job another process started (the update helper). */
export function startAction(ctx: ActionCtx, name: string, values: LogValues = {}, { secrets, id }: { secrets?: Secrets; id?: string } = {}): Action {
  const actionId = id ?? randomBytes(3).toString("hex");
  const startedAt = Date.now();
  let step: { name: string; startedAt: number } | null = null;
  const write = (text: string, level: "info" | "error" = "info") => writeLogLine(ctx, level, "action", `id=${actionId} action=${name} ${text}`, secrets);
  const endStep = (result: "done" | "failed") => {
    if (step) write(`step=${step.name} ${result} ms=${Date.now() - step.startedAt}`);
  };
  write(`${id ? "continue" : "start"}${format({ by: currentActor(), home: ctx.home, ...values })}`);
  return {
    id: actionId,
    step(next) {
      if (step?.name === next) return;
      endStep("done");
      step = { name: next, startedAt: Date.now() };
      write(`step=${next} start`);
    },
    note: (label, noted = {}) => write(`${label}${format(noted)}`),
    done(noted = {}) {
      endStep("done");
      step = null;
      write(`end result=done ms=${Date.now() - startedAt}${format(noted)}`);
    },
    fail(error, noted = {}) {
      endStep("failed");
      write(`end result=failed${format({ step: step?.name, ms: Date.now() - startedAt, ...noted, reason: reasonOf(error) })}`, "error");
      step = null;
    },
  };
}

/** One step of a job: a throw ends the job's record as failed at this step. */
export async function runRecordedStep<T>(action: Action, name: string, task: () => T | Promise<T>): Promise<T> {
  action.step(name);
  try {
    return await task();
  } catch (error) {
    // recorded, then passed on unchanged
    action.fail(error);
    throw error;
  }
}

/** Records a job around `task`; its error is passed on unchanged. */
export async function recorded<T>(ctx: ActionCtx, name: string, values: LogValues, task: (action: Action) => Promise<T>): Promise<T> {
  const action = startAction(ctx, name, values);
  try {
    const taskResult = await task(action);
    action.done();
    return taskResult;
  } catch (error) {
    // recorded, then passed on unchanged
    action.fail(error);
    throw error;
  }
}
