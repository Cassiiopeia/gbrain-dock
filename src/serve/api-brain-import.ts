// Engine API routes of "bring an existing brain over": find brains, plan one copy, apply (copy > verify > repoint tools after a yes), undo.
// The source is only read; nothing is applied without POST /brain-import/apply.

import { existsSync } from "node:fs";
import { applyConfigPatch } from "../commands/config.ts";
import { harnessCommand } from "../commands/harness.ts";
import { join } from "node:path";
import type { Ctx } from "../core/context.ts";
import { DockError, ok } from "../core/contract.ts";
import { discoverBrains, gbrainLockProbe, type LockProbe } from "../onboarding/brain-discovery.ts";
import { applyBrainImport, describeSearchByMeaning, planBrainImport, undoBrainImport } from "../onboarding/brain-import.ts";
import { applyRepoint, findToolsOnOldBrain, undoRepoint } from "../onboarding/brain-repoint.ts";
import { body, type RouteHandler } from "./api-system.ts";

const IMPORT_FOLDER_NAME = "brain-import";
/** The copy's home folder (its `.gbrain` is inside) and the undo ledgers live under the state folder. */
const COPY_HOME_FOLDER_NAME = "brain-home";

export interface BrainImportDeps {
  requestCtx: (apply: boolean) => Ctx;
  /** Answers whether a brain folder is open elsewhere; "unknown" blocks the copy. */
  probe: (ctx: Ctx) => LockProbe;
  /** Writes dock's own connection into the tools (the normal harness apply) and removes it again on undo. */
  connectTools: (ctx: Ctx) => Promise<void>;
  disconnectTools: (ctx: Ctx) => Promise<void>;
  /** Saves paths.gbrainHome in config.json (null = back to the user's home). */
  setBrainHome: (ctx: Ctx, folder: string | null) => void;
  /** The running gbrain server keeps the old folder until it is restarted on the new one (queued, not awaited). */
  restartServer: () => void;
}

interface SourceRequest {
  source: string;
  /** The one yes: repoint the tools that still run on the old brain. */
  repointTools?: boolean;
}

export function brainImportRoutes(deps: BrainImportDeps): Record<string, RouteHandler> {
  const ledgerFolder = (ctx: Ctx) => join(ctx.stateDir, IMPORT_FOLDER_NAME);
  const hasRepointRecord = (ctx: Ctx) => existsSync(join(ledgerFolder(ctx), "brain-repoint.json"));
  const copyHome = (ctx: Ctx) => join(ctx.stateDir, COPY_HOME_FOLDER_NAME);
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
        await planBrainImport(ctx, found.folder, join(copyHome(ctx), ".gbrain"), deps.probe(ctx));
      } catch (error) {
        // Only a failed check is an answer; anything else is a real error
        if (!(error instanceof DockError)) throw error;
        blockedBy = { code: error.code, message: error.message };
      }
      return ok("brain-import", "plan", {
        source: found.folder,
        target: join(copyHome(ctx), ".gbrain"),
        sizeBytes: found.sizeBytes,
        blockedBy,
        toolsOnOldBrain: findToolsOnOldBrain(ctx, found.folder),
        searchByMeaning: describeSearchByMeaning(found, ctx.config.ai.embeddingDimensions),
      });
    },
    "POST /brain-import/apply": async (req) => {
      const request = await body<SourceRequest>(req);
      const ctx = deps.requestCtx(true);
      const plan = await planBrainImport(ctx, request.source, join(copyHome(ctx), ".gbrain"), deps.probe(ctx));
      const ledger = applyBrainImport(ctx, plan, ledgerFolder(ctx));
      deps.setBrainHome(ctx, copyHome(ctx));
      deps.restartServer();
      // Tools still on the old brain keep writing there: repointed only on the one yes, otherwise reported
      const tools = findToolsOnOldBrain(ctx, plan.source);
      const repoint = request.repointTools === true && tools.repointable.length ? applyRepoint(ctx, tools.repointable, ledgerFolder(ctx)) : null;
      if (repoint) await deps.connectTools(deps.requestCtx(true));
      return ok("brain-import", "applied", { ledger, toolsStillOnOldBrain: repoint ? [] : tools.repointable, repointSkipped: repoint?.skipped ?? [] }, { apply: true });
    },
    "POST /brain-import/undo": async () => {
      const ctx = deps.requestCtx(true);
      await deps.disconnectTools(ctx);
      // No tool was repointed: there is no repoint record, the copy is still removed
      const repoint = hasRepointRecord(ctx) ? undoRepoint(ledgerFolder(ctx)) : { restored: [], kept: [] };
      deps.setBrainHome(ctx, null);
      deps.restartServer();
      const removedCopy = undoBrainImport(ledgerFolder(ctx));
      return ok("brain-import", "applied", { removedCopy, restoredTools: repoint.restored, keptTools: repoint.kept }, { apply: true });
    },
  };
}

/** The routes wired to the real probe, harness apply/remove and config.json. */
export function liveBrainImportRoutes(requestCtx: (apply: boolean) => Ctx, restartServer: () => void): Record<string, RouteHandler> {
  return brainImportRoutes({
    requestCtx,
    probe: gbrainLockProbe,
    connectTools: async (ctx) => void (await harnessCommand(ctx, { action: "apply" })),
    disconnectTools: async (ctx) => void (await harnessCommand(ctx, { action: "remove" })),
    setBrainHome: (ctx, folder) => void applyConfigPatch(ctx, { paths: { gbrainHome: folder } }),
    restartServer,
  });
}
