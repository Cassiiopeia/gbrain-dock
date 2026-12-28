// Mock of the first-setup and existing-gbrain screens (dev server with --mock): made-up brains on a made-up PC; nothing touches a real folder.

import type { ExistingGbrainView } from "../../onboarding/existing-gbrain.ts";
import type { FirstSetupViewMethods } from "../types-first-setup.ts";

const SOURCE = "/Users/example/.gbrain";
const TOTAL_BYTES = 412_000_000;
const TARGET = "/Users/example/.gbrain-dock/brain-home/.gbrain";

/** The legacy-connection notice mock rides with the first-setup mocks (same screen family: what an older version set up). */
export { mockLegacyNoticeMethods } from "./store-legacy-notice.ts";
import type { FeatureViewMethods } from "../types.ts";
import { featureSettingsMethods } from "./store-features.ts";

/** A made-up user's own gbrain: a Postgres brain on another computer (reached through a tunnel), with a server, a tunnel job and AI tools already connected. */
const MOCK_EXISTING_GBRAIN: ExistingGbrainView = {
  isFound: true,
  isPending: true,
  choice: null,
  enabledJobs: [],
  version: null,
  brain: { folder: SOURCE, engine: "postgres", databaseEndpoint: "127.0.0.1:15433", isRemote: true, canCopy: false, sizeBytes: null },
  servers: [{ pid: 4242, port: 3134 }],
  backgroundJobs: ["example.gbrain-tunnel"],
  connectedTools: [{ tool: "claude-code", serverName: "gbrain" }, { tool: "claude-code", serverName: "gbrain-team" }, { tool: "codex", serverName: "gbrain" }],
  separate: { brainHome: "/Users/example/.gbrain-dock/brain-home", port: 3131 },
};

export function mockFirstSetupMethods(): FirstSetupViewMethods & FeatureViewMethods {
  let existing: ExistingGbrainView = MOCK_EXISTING_GBRAIN;
  let isCopied = false;
  let isRepointed = false;
  let startedAt = 0;
  return {
    // Kept here: the store file is at its size limit.
    ...featureSettingsMethods(),
    getExistingGbrain: async () => existing,
    useFolderBrain: async () => ({ chosen: true }),
    answerExistingGbrain: async (request) => {
      existing = { ...existing, isPending: false, choice: request.choice === "separate" ? null : request.choice, enabledJobs: request.choice === "use-as-is" ? (request.jobs ?? []) : [] };
      return existing;
    },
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
      canStartEmpty: true,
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
    getUndoableImport: async () => ({ record: isCopied ? { source: SOURCE, tools: [{ tool: "claude-code", file: "~/.claude.json" }, { tool: "codex", file: "~/.codex/config.toml" }], after: { folder: SOURCE, hasBrain: true, isSource: true } } : null }),
    undoFirstSetupImport: async () => {
      const removedCopy = isCopied;
      isCopied = false;
      startedAt = 0;
      return { removedCopy, restoredTools: ["claude-code", "codex"], keptTools: [] };
    },
  };
}
