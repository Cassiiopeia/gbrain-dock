// The app process itself over the engine API: stopping serve, Ollama start/stop, log tails and sign-in autostart.

import { m } from "../core/i18n.ts";
import type { AutostartStatus } from "../core/contract.ts";
import type { ShellPathView } from "../core/shell-path.ts";
import { EngineCallError, type EngineCalls } from "./engine-calls.ts";
import { parseLogLine } from "./engine-mappers.ts";
import type { EngineAdapter, LogFile } from "./types.ts";

const LOG_FILES: LogFile[] = ["server", "maintenance", "maintenance-output", "ollama"];
const DEFAULT_LOG_TAIL = 200;
/** The runs' lines are a small share of the server log: look this far back before keeping the last `tail`. */
const RUN_LOOKBACK_LINES = 5000;

export function systemMethods(calls: EngineCalls): Pick<EngineAdapter, "stopServe" | "controlOllama" | "getLogs" | "getShellPath" | "setShellPath"> {
  return {
    async stopServe() {
      await calls.call("POST", "/serve/stop", {});
      return { stopping: true };
    },

    async controlOllama(action) {
      if (action !== "start" && action !== "stop") throw new EngineCallError("bad_request", m("server-routes.start-stop"));
      await calls.call("POST", `/ollama/${action}`, {});
      return calls.getStatus();
    },

    getShellPath: () => calls.call<ShellPathView>("GET", "/shell-path"),

    setShellPath: (isAdded) => calls.call<ShellPathView>(isAdded ? "PUT" : "DELETE", "/shell-path", {}),

    async getLogs(file, tail = DEFAULT_LOG_TAIL) {
      if (!LOG_FILES.includes(file)) throw new EngineCallError("bad_request", m("engine-system.01", { files: LOG_FILES.join(", ") }));
      const runs = file === "maintenance";
      const engineFile = runs ? "server" : file === "maintenance-output" ? "maintenance" : file;
      const { lines } = await calls.call<{ lines: string[] }>("GET", `/logs?file=${engineFile}&tail=${runs ? RUN_LOOKBACK_LINES : encodeURIComponent(String(tail))}`);
      const entries = lines.map(parseLogLine);
      return runs ? entries.filter((entry) => entry.source === "maintenance").slice(-tail) : entries;
    },
  };
}

export const readAutostart = (calls: EngineCalls) => calls.call<AutostartStatus>("GET", "/autostart");

export const writeAutostart = (calls: EngineCalls, enabled: boolean) => calls.call<AutostartStatus>("PUT", "/autostart", { enabled });
