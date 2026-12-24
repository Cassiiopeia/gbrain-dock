// --healthy: the mock with nothing to fix or announce, for the README and website pictures. The plain mock keeps its problem states.

import type { EngineAdapter } from "../types.ts";
import { createMockAdapter } from "./store.ts";
import { m } from "../../core/i18n.ts";

/** The preview server's mock: problem states by default, healthy when asked */
export function loadMockStore({ firstRun, isHealthy }: { firstRun: boolean; isHealthy: boolean }): EngineAdapter {
  const mock = createMockAdapter({ firstRun });
  return isHealthy ? toHealthyAdapter(mock) : mock;
}

// How long ago the pictures' last document indexing ran
const INDEXED_AGO_MS = 60 * 60 * 1000;

const isAlarm = (level: string): boolean => level.toUpperCase() === "WARN" || level.toUpperCase() === "ERROR";

/** Wraps each read so the answer stays healthy even after the mock reseeds (language change) */
function toHealthyAdapter(mock: EngineAdapter): EngineAdapter {
  return {
    ...mock,
    // One-time notices and feature cards: already answered
    getExistingGbrain: async () => ({ ...(await mock.getExistingGbrain()), isPending: false, choice: "use-as-is" as const }),
    getLegacyNotice: async () => ({ isPending: false, connections: [] }),
    getFeatureSettings: async () => ({ choices: {}, seen: ["activityStrip"], answeredHighlights: ["conversationSaving", "backup", "postgresql"] }),
    // The mock reports one tool switched off by the user
    getHealth: async () => {
      const health = await mock.getHealth();
      return { ...health, items: health.items.map((item) => (item.id === "harness" ? { ...item, detail: m("store.07") } : item)) };
    },
    // No log or update dots
    getStatus: async () => {
      const status = await mock.getStatus();
      return { ...status, logs: status.logs.filter((entry) => !isAlarm(entry.level)) };
    },
    getLogProblem: async () => ({ lastErrorAt: null }),
    getUpdateState: async () => {
      const update = await mock.getUpdateState();
      return { ...update, hasUpdate: false, latestVersion: update.currentVersion };
    },
    getShellPath: async () => ({ ...(await mock.getShellPath()), state: "added" as const }),
    // Every folder indexed, every session summarized, last run clean
    listFolders: async () => {
      const lastIndexedAt = new Date(Date.now() - INDEXED_AGO_MS).toISOString();
      return (await mock.listFolders()).map(({ error: _error, folders, ...folder }) => ({
        ...folder,
        lastIndexedAt,
        status: "idle" as const,
        folders: folders?.map(({ error: _nestedError, ...nested }) => ({ ...nested, lastIndexedAt, status: "idle" as const })),
      }));
    },
    getSessions: async (params) => {
      const page = await mock.getSessions(params);
      return {
        ...page,
        totals: { ...page.totals, summarized: page.totals.sessions, pending: 0 },
        tools: page.tools.map((tool) => ({ ...tool, summarized: tool.sessions, pending: 0 })),
        items: page.items.map((item) => ({ ...item, isSummarized: true, model: item.model ?? "gpt-5-mini", giveUp: null })),
      };
    },
    getMaintenanceProgress: async () => {
      const progress = await mock.getMaintenanceProgress();
      const run = progress.run;
      if (!run) return progress;
      return {
        ...progress,
        stages: progress.stages.map((stage) => (stage.state === "failed" ? { ...stage, state: "done" as const, detail: null } : stage)),
        run: {
          ...run,
          issues: [],
          steps: run.steps.map((step) => (step.name === "summarize" ? { ...step, result: "ok" } : step)),
          summarize: run.summarize && { ...run.summarize, summarized: run.summarize.total - run.summarize.unchanged, failed: 0, givenUp: 0, fallbackUsed: 0, stoppedBy: null, failures: [] },
        },
      };
    },
    // One connected profile per tool on top, the other profiles simply not connected
    listHarnesses: async () => {
      const connectedTools = new Set<string>();
      return (await mock.listHarnesses())
        .map((item) => {
          const isConnected = !connectedTools.has(item.target.harness);
          connectedTools.add(item.target.harness);
          return {
            ...item,
            connection: isConnected ? ("gbrain-dock" as const) : ("not_connected" as const),
            live: isConnected ? ("connected" as const) : undefined,
            enabled: isConnected,
            verification: "verified" as const,
            optedOut: false,
            isNew: false,
            otherBrain: null,
            canReplaceOwnEntry: false,
            replacedOriginal: null,
          };
        })
        .sort((left, right) => Number(right.enabled) - Number(left.enabled));
    },
  };
}
