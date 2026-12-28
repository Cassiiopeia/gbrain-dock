// Engine API routes of "bring an existing brain over": find brains, plan one copy, apply (copy > verify > repoint tools after a yes), undo (the copy is set aside).
// The source is only read; nothing is applied without POST /brain-import/apply.

import { canChangeEmbedding } from "../onboarding/embedding-backup.ts";
import { existsSync } from "node:fs";
import { applyConfigPatch } from "../commands/config.ts";
import { harnessCommand } from "../commands/harness.ts";
import { join, resolve } from "node:path";
import { type Ctx, gbrainHomeOf } from "../core/context.ts";
import { isSameFile } from "../core/same-file.ts";
import { DockError, ok } from "../core/contract.ts";
import { hasSecret } from "../core/secrets.ts";
import type { BrainImportLedger } from "../onboarding/brain-import.ts";
import { discoverBrains, gbrainLockProbe, type LockProbe } from "../onboarding/brain-discovery.ts";
import { clearImportPending, describeSearchByMeaning, forgetImport, planBrainImport, readImportToUndo, recordedImport, setImportedCopyAside } from "../onboarding/brain-import.ts";
import { applyBrainImportWithProgress, copyFailureCodeOf, type CopyPhase } from "../onboarding/brain-import-progress.ts";
import { applyRepoint, clearPendingRepoint, findToolsOnOldBrain, IMPORT_FOLDER_NAME, repointedEntries, repointedTools, savePendingRepoint, undoRepoint } from "../onboarding/brain-repoint.ts";
import { dockBrainHome } from "../onboarding/dock-brain-home.ts";
import { makeAppLog } from "../core/app-log.ts";
import { errorMessage } from "../core/errors.ts";
import { makeGbrainRunner } from "../core/gbrain.ts";
import { moveSourcesIntoCopy } from "../core/source-relocate.ts";
import { copyEnv } from "../core/database-address.ts";
import { body, type RouteHandler } from "./api-system.ts";

export interface BrainImportDeps {
  requestCtx: (apply: boolean) => Ctx;
  /** Answers whether a brain folder is open elsewhere; "unknown" blocks the copy. */
  probe: (ctx: Ctx) => LockProbe;
  /** Writes dock's own connection into the tools (the normal harness apply) and removes it again on undo. */
  connectTools: (ctx: Ctx) => Promise<void>;
  disconnectTools: (ctx: Ctx, tool: string) => Promise<void>;
  /** Whether a tool can be given the app's own entry right now (its server has a token). */
  canConnectTools: (ctx: Ctx) => Promise<boolean>;
  /** Saves paths.gbrainHome in config.json (null = back to the user's home). */
  setBrainHome: (ctx: Ctx, folder: string | null) => void;
  /** The running gbrain server keeps the old folder until it is restarted on the new one (queued, not awaited). */
  restartServer: () => void;
  /** Runs the copy as a maintenance job (the dock server keeps running; one job at a time). */
  runJob: (label: string, run: () => Promise<void>) => Promise<void>;
  /** A job that runs with the gbrain server stopped. */
  runStoppedJob: (label: string, run: () => Promise<void>) => Promise<void>;
}

/** The copy as the screen sees it: phase (copy, check, switch tools), bytes, and the result or the reason when it ended. */
export interface ImportRunState {
  phase: "idle" | CopyPhase | "switch" | "done" | "failed" | "stopped";
  copiedBytes: number;
  totalBytes: number;
  result: { ledger: BrainImportLedger; toolsStillOnOldBrain: unknown[]; repointSkipped: string[] } | null;
  error: { code: string; message: string } | null;
}

const RUNNING_PHASES = new Set(["copy", "check", "switch"]);

interface SourceRequest {
  source: string;
  /** The one yes: repoint the tools that still run on the old brain. */
  /** Ids of the tools the person left on that may move to the copy; tools switched off keep their settings. */
  repointTools?: string[];
}

/** The brain the app opens once the undo clears its setting: not always the folder the copy came from. */
function brainAfterUndo(ctx: Ctx, source: string): { folder: string; hasBrain: boolean; isSource: boolean } {
  const cleared = { ...ctx.config, paths: { ...ctx.config.paths, gbrainHome: null } };
  const folder = join(gbrainHomeOf(cleared, ctx.isolated, ctx.home, ctx.env), ".gbrain");
  return { folder, hasBrain: existsSync(join(folder, "config.json")), isSource: isSameFile(folder, source) };
}

export function brainImportRoutes(deps: BrainImportDeps): Record<string, RouteHandler> {
  const ledgerFolder = (ctx: Ctx) => join(ctx.stateDir, IMPORT_FOLDER_NAME);
  const hasRepointRecord = (ctx: Ctx) => existsSync(join(ledgerFolder(ctx), "brain-repoint.json"));
  let run: ImportRunState = { phase: "idle", copiedBytes: 0, totalBytes: 0, result: null, error: null };
  let stopCopy = () => {};
  return {
    "GET /brain-import/discover": async () => {
      const ctx = deps.requestCtx(false);
      return ok("brain-import", "status", await discoverBrains(ctx, deps.probe(ctx)));
    },
    "POST /brain-import/plan": async (req) => {
      const { source } = await body<SourceRequest>(req);
      const ctx = deps.requestCtx(false);
      const found = (await discoverBrains(ctx, deps.probe(ctx))).local.find((brain) => brain.folder.toLowerCase() === String(source).toLowerCase());
      if (!found) throw new DockError("bad_request", "that folder is not one of the brains found on this PC");
      // The checks run as a plan: a block is an answer (shown on screen), not an error
      let blockedBy: { code: string; message: string } | null = null;
      try {
        await planBrainImport(ctx, found.folder, join(dockBrainHome(ctx), ".gbrain"), deps.probe(ctx));
      } catch (error) {
        // Only a failed check is an answer; anything else is a real error
        if (!(error instanceof DockError)) throw error;
        blockedBy = { code: error.code, message: error.message };
      }
      return ok("brain-import", "plan", {
        source: found.folder,
        target: join(dockBrainHome(ctx), ".gbrain"),
        sizeBytes: found.sizeBytes,
        blockedBy,
        // Without a copy Dock would use the brain already in its own folder, which it may not change: empty is not possible there
        canStartEmpty: canChangeEmbedding(ctx),
        toolsOnOldBrain: findToolsOnOldBrain(ctx, found.folder),
        searchByMeaning: describeSearchByMeaning(found, ctx.config.ai.embeddingDimensions),
      });
    },
    "POST /brain-import/apply": async (req) => {
      const request = await body<SourceRequest>(req);
      if (RUNNING_PHASES.has(run.phase)) throw new DockError("bad_request", "a copy is already running");
      const ctx = deps.requestCtx(true);
      // The checks run before anything starts: a block comes back as an error
      const plan = await planBrainImport(ctx, request.source, join(dockBrainHome(ctx), ".gbrain"), deps.probe(ctx));
      const controller = new AbortController();
      run = { phase: "copy", copiedBytes: 0, totalBytes: plan.sourceSizeBytes, result: null, error: null };
      stopCopy = () => controller.abort();
      void deps.runJob("copy brain", async () => {
        try {
          const ledger = await applyBrainImportWithProgress(ctx, plan, ledgerFolder(ctx), { signal: controller.signal, onProgress: (progress) => void (run = { ...run, ...progress }), probe: deps.probe(ctx) });
          run.phase = "switch";
          // Before the switch: the copy must not go on writing into the folder it was copied from
          try {
            const copyCtx = { ...ctx, gbrainHome: dockBrainHome(ctx) };
            await moveSourcesIntoCopy(makeGbrainRunner(copyCtx), plan.source, plan.target, copyEnv(ctx.gbrainHome, ctx.stateDir, ctx.env));
          } catch (error) {
            // Not switched: the copy is set aside and the old brain stays the one in use
            try {
              setImportedCopyAside(ledger, ctx.now());
              forgetImport(ledgerFolder(ctx));
              clearImportPending(ledgerFolder(ctx));
            } catch (asideError) {
              // The pending mark stays, so the next start sets the copy aside; the first cause is the one to show
              makeAppLog(ctx).error("brain", `the copy could not be set aside: ${errorMessage(asideError)}`);
            }
            throw error;
          }
          deps.setBrainHome(ctx, dockBrainHome(ctx));
          clearImportPending(ledgerFolder(ctx));
          deps.restartServer();
          // Tools still on the old brain keep writing there: repointed only on the one yes, otherwise reported
          const tools = findToolsOnOldBrain(ctx, plan.source);
          const chosen = tools.repointable.filter((entry) => request.repointTools?.includes(entry.tool));
          // Removing the old entry before the new one can be written would leave the tool without any: the setup step does both then
          const canRepointNow = chosen.length > 0 && (await deps.canConnectTools(ctx));
          clearPendingRepoint(ledgerFolder(ctx));
          if (chosen.length && !canRepointNow) savePendingRepoint(ledgerFolder(ctx), chosen);
          const repoint = canRepointNow ? applyRepoint(ctx, chosen, ledgerFolder(ctx)) : null;
          if (repoint) await deps.connectTools(deps.requestCtx(true));
          run = { ...run, phase: "done", result: { ledger, toolsStillOnOldBrain: tools.repointable.filter((entry) => !chosen.includes(entry)), repointSkipped: repoint?.skipped ?? [] } };
        } catch (error) {
          // The run state tells the screen how it ended (stopped or failed)
          const isDockError = error instanceof DockError;
          run = { ...run, phase: controller.signal.aborted ? "stopped" : "failed", error: { code: isDockError ? error.code : copyFailureCodeOf(error), message: error instanceof Error ? error.message : String(error) } };
        }
      }).catch(() => {
        // The job reports its own end in the run state; a rejected job result needs no second answer
      });
      return ok("brain-import", "started", { started: true }, { apply: true });
    },
    "GET /brain-import/progress": async () => ok("brain-import", "status", run),
    "POST /brain-import/stop": async () => {
      stopCopy();
      return ok("brain-import", "applied", { stopped: RUNNING_PHASES.has(run.phase) }, { apply: true });
    },
    "GET /brain-import/undo": async () => {
      const ctx = deps.requestCtx(false);
      const folder = ledgerFolder(ctx);
      // Offered only once the app runs on the copy: not while it is made, nor when the switch never happened
      const isSwitched = !RUNNING_PHASES.has(run.phase) && !!ctx.config.paths.gbrainHome && resolve(ctx.config.paths.gbrainHome) === resolve(dockBrainHome(ctx));
      const ledger = isSwitched ? recordedImport(folder) : null;
      return ok("brain-import", "status", { record: ledger && { source: ledger.source, tools: repointedEntries(folder), after: brainAfterUndo(ctx, ledger.source) } });
    },
    "POST /brain-import/undo": async () => {
      if (RUNNING_PHASES.has(run.phase)) throw new DockError("bad_request", "a copy is already running");
      const ctx = deps.requestCtx(true);
      // Every check comes before the first change
      const ledger = readImportToUndo(ledgerFolder(ctx));
      let keptCopyFolder: string | null = null;
      let repoint: { restored: string[]; kept: string[] } = { restored: [], kept: [] };
      await deps.runStoppedJob("undo brain import", async () => {
        keptCopyFolder = setImportedCopyAside(ledger, ctx.now());
        clearPendingRepoint(ledgerFolder(ctx));
        // Only the tools the copy moved; one connected before the import stays connected
        for (const tool of repointedTools(ledgerFolder(ctx))) await deps.disconnectTools(ctx, tool);
        if (hasRepointRecord(ctx)) repoint = undoRepoint(ledgerFolder(ctx));
        deps.setBrainHome(ctx, null);
        forgetImport(ledgerFolder(ctx));
      });
      deps.restartServer();
      return ok("brain-import", "applied", { removedCopy: keptCopyFolder !== null, keptCopyFolder, restoredTools: repoint.restored, keptTools: repoint.kept }, { apply: true });
    },
  };
}

/** The routes wired to the real probe, harness apply/remove and config.json. */
export function liveBrainImportRoutes(requestCtx: (apply: boolean) => Ctx, restartServer: () => void, runJob: BrainImportDeps["runJob"], runStoppedJob: BrainImportDeps["runStoppedJob"]): Record<string, RouteHandler> {
  return brainImportRoutes({
    requestCtx,
    probe: gbrainLockProbe,
    // Only refreshes connections that already exist: a new one needs the person's yes, given per tool on the screen
    connectTools: async (ctx) => void (await harnessCommand(ctx, { action: "apply", onlyConnected: true })),
    canConnectTools: async (ctx) => hasSecret(ctx, "mcp-token"),
    disconnectTools: async (ctx, tool) => void (await harnessCommand(ctx, { action: "remove", harness: tool })),
    setBrainHome: (ctx, folder) => void applyConfigPatch(ctx, { paths: { gbrainHome: folder } }),
    restartServer,
    runJob,
    runStoppedJob,
  });
}
