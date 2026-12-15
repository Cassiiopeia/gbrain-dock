// Mock of the first-setup screens (dev server with --mock): one made-up brain on a made-up PC; nothing touches a real folder.

import type { FirstSetupViewMethods } from "../types-first-setup.ts";

const SOURCE = "/Users/example/.gbrain";
const TARGET = "/Users/example/.gbrain-dock/brain-home/.gbrain";

export function mockFirstSetupMethods(): FirstSetupViewMethods {
  let isCopied = false;
  return {
    discoverFirstSetup: async () => ({
      local: [{ folder: SOURCE, origins: ["default-folder", "claude-code"], isValid: true, engine: "pglite", embeddingModel: "nomic-embed-text", embeddingDimensions: 768, sizeBytes: 412_000_000, newestChangeAt: "2026-12-14T09:20:00.000Z", isInUse: false, holder: null, connectedTools: ["claude-code", "codex"] }],
      remote: [],
    }),
    planFirstSetupImport: async () => ({
      source: SOURCE,
      target: TARGET,
      sizeBytes: 412_000_000,
      blockedBy: null,
      toolsOnOldBrain: { repointable: [{ tool: "claude-code", file: "~/.claude.json", serverName: "gbrain" }, { tool: "codex", file: "~/.codex/config.toml", serverName: "gbrain" }], isUndetectedToolPossible: true },
      searchByMeaning: { isAvailable: true },
    }),
    applyFirstSetupImport: async (request) => {
      isCopied = true;
      return { ledger: { source: SOURCE, target: TARGET, copiedAt: "2026-12-15T13:00:00.000Z", fileCount: 214, sizeBytes: 412_000_000 }, toolsStillOnOldBrain: request.repointTools ? [] : [{ tool: "claude-code", file: "~/.claude.json", serverName: "gbrain" }], repointSkipped: [] };
    },
    undoFirstSetupImport: async () => {
      const removedCopy = isCopied;
      isCopied = false;
      return { removedCopy, restoredTools: ["claude-code", "codex"], keptTools: [] };
    },
  };
}
