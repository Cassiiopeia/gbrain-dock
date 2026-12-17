// Mock of the first-setup screens (dev server with --mock): one made-up brain on a made-up PC; nothing touches a real folder.

import type { FirstSetupViewMethods } from "../types-first-setup.ts";

const SOURCE = "/Users/example/.gbrain";
const TOTAL_BYTES = 412_000_000;
const TARGET = "/Users/example/.gbrain-dock/brain-home/.gbrain";

/** The legacy-connection notice mock rides with the first-setup mocks (same screen family: what an older version set up). */
export { mockLegacyNoticeMethods } from "./store-legacy-notice.ts";
import type { FeatureViewMethods } from "../types.ts";
import { featureSettingsMethods } from "./store-features.ts";

export function mockFirstSetupMethods(): FirstSetupViewMethods & FeatureViewMethods {
  let isCopied = false;
  let isRepointed = false;
  let startedAt = 0;
  return {
    // Kept here: the store file is at its size limit.
    ...featureSettingsMethods(),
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
      startedAt = Date.now();
      isRepointed = request.repointTools.length > 0;
      return { started: true };
    },
    firstSetupProgress: async () => {
      // Made-up copy: 3 seconds of bytes, a short check, then done
      const elapsed = startedAt === 0 ? 0 : Date.now() - startedAt;
      const copiedBytes = Math.min(TOTAL_BYTES, Math.round((elapsed / 3000) * TOTAL_BYTES));
      if (startedAt === 0) return { phase: "idle", copiedBytes: 0, totalBytes: TOTAL_BYTES, result: null, error: null };
      if (elapsed < 3000) return { phase: "copy", copiedBytes, totalBytes: TOTAL_BYTES, result: null, error: null };
      if (elapsed < 3500) return { phase: "check", copiedBytes, totalBytes: TOTAL_BYTES, result: null, error: null };
      isCopied = true;
      return { phase: "done", copiedBytes, totalBytes: TOTAL_BYTES, error: null, result: { ledger: { source: SOURCE, target: TARGET, copiedAt: "2026-12-15T13:00:00.000Z", fileCount: 214, sizeBytes: TOTAL_BYTES }, toolsStillOnOldBrain: isRepointed ? [] : [{ tool: "claude-code", file: "~/.claude.json", serverName: "gbrain" }], repointSkipped: [] } };
    },
    stopFirstSetupImport: async () => {
      startedAt = 0;
      return { stopped: true };
    },
    undoFirstSetupImport: async () => {
      const removedCopy = isCopied;
      isCopied = false;
      startedAt = 0;
      return { removedCopy, restoredTools: ["claude-code", "codex"], keptTools: [] };
    },
  };
}
