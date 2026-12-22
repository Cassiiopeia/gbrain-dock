// Mock of the process-level controls: stopping the app, Ollama start/stop and the three log files.

import type { EngineAdapter, LogEntry, LogFile } from "../types.ts";

export interface OpsHost {
  /** The server log lines the mock status already shows. */
  serverLogs(): LogEntry[];
  log(level: LogEntry["level"], source: string, message: string): void;
  isOllamaRunning(): boolean;
  setOllamaRunning(running: boolean): void;
  stopServer(): void;
  status: EngineAdapter["getStatus"];
}

const SEED_FILE_LOGS: Record<Exclude<LogFile, "server">, [level: LogEntry["level"], message: string][]> = {
  maintenance: [
    ["info", "run started (schedule)"],
    ["info", "import: 2 folders changed, importing"],
    ["info", "import: ok (4s)"],
    ["info", "embed: ok (11s)"],
    ["warn", "summarize: skipped (no new sessions)"],
    ["info", "run finished"],
  ],
  "maintenance-output": [
    ["info", "=== gbrain import /docs --source common"],
    ["info", "imported 12 pages"],
    ["info", "=== gbrain embed --stale"],
    ["info", "embedded 31 chunks"],
  ],
  ollama: [
    ["info", "ollama serve started"],
    ["info", "Ollama answers on the configured URL"],
  ],
};

export function mockOpsMethods(host: OpsHost): Pick<EngineAdapter, "stopServe" | "controlOllama" | "getLogs" | "getShellPath" | "setShellPath"> {
  const extra: Record<"ollama", LogEntry[]> = { ollama: [] };
  const entry = (level: LogEntry["level"], source: string, message: string): LogEntry => ({ ts: new Date().toISOString(), level, source, message });
  const shellPathView = (isAdded: boolean) => ({ state: isAdded ? ("added" as const) : ("can_add" as const), file: "~/.zprofile", preview: `export PATH="$PATH":'~/Library/Application Support/gbrain-dock/bun'`, manual: null, backup: null });
  let isShellPathAdded = false;
  return {
    getShellPath: async () => shellPathView(isShellPathAdded),
    setShellPath: async (isAdded) => shellPathView((isShellPathAdded = isAdded)),
    async stopServe() {
      host.stopServer();
      host.log("info", "app", "serve stopped by user");
      return { stopping: true };
    },
    async controlOllama(action) {
      host.setOllamaRunning(action === "start");
      extra.ollama.push(entry("info", "ollama", action === "start" ? "ollama serve started (UI)" : "stopped ollama serve (UI)"));
      return host.status();
    },
    async getLogs(file: LogFile, tail = 200) {
      const lines = file === "server" ? host.serverLogs() : [...SEED_FILE_LOGS[file].map(([level, message]) => entry(level, file, message)), ...(file === "ollama" ? extra.ollama : [])];
      return lines.slice(-tail);
    },
  };
}
