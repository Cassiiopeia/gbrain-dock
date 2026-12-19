// Time limit and restart handling for the UI's reads: a request that gets no answer ends with an error
// instead of leaving a loading placeholder, and a refused connection (the engine restarting) is repeated a few times.

import { t } from "./i18n.js";

/** A read (GET) that gets no answer within this time ends with an error, so no loading placeholder stays forever. */
export const READ_TIMEOUT_MS = 8000;

/** Waits before a read is repeated after the server refused the connection (it restarts after an update). */
const RESTART_RETRY_WAITS_MS = [500, 1000, 2000];

export function loadError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** A signal that aborts when the caller's signal does or when the time is up (isTimedOut tells which). */
export function limitedSignal(callerSignal, limitMs) {
  const controller = new AbortController();
  let isTimedOut = false;
  const timer = setTimeout(() => {
    isTimedOut = true;
    controller.abort();
  }, limitMs);
  const abortWithCaller = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener("abort", abortWithCaller, { once: true });
  return {
    signal: controller.signal,
    isTimedOut: () => isTimedOut,
    release() {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", abortWithCaller);
    },
  };
}

/** Pauses without keeping a screen the user left waiting. */
function pauseUnlessAborted(ms, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

/** fetch(); a read whose connection was refused is repeated while the time limit allows (nothing was changed on the server). */
export async function fetchRepeatedWhileRefused(path, init, { isRead, limitMs, startedAt, limit }) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(path, init);
    } catch (error) {
      if (limit?.isTimedOut()) throw loadError("timeout", t("loader.timeout", { seconds: Math.round(limitMs / 1000) }));
      const isRefused = error instanceof TypeError && isRead && !init.signal?.aborted;
      const wait = RESTART_RETRY_WAITS_MS[attempt];
      if (!isRefused) throw error;
      if (wait === undefined || Date.now() - startedAt + wait >= (limitMs ?? READ_TIMEOUT_MS)) throw loadError("unreachable", t("loader.restarting"));
      await pauseUnlessAborted(wait, init.signal);
    }
  }
}
